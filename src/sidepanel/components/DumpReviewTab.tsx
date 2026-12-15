import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderPlus,
  Loader2,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { getDumpFolderId, getFolderHierarchy, getQuarantineFolderId } from '../../lib/bookmarks';
import { getAllBookmarkMetas } from '../../lib/db';
import { sendRuntimeMessage } from '../../lib/runtimeClient';
import { getSettings } from '../../lib/settings';
import { deleteBookmarkAndMeta } from '../../lib/tsundoku';
import type { AnalysisJobState, BookmarkMeta, FolderNode, LlmLiveTrace } from '../../types';

const ANALYSIS_JOB_KEY = 'analysis_job_state';

interface DumpReviewTabProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
  onRefreshBadge: () => void;
}

interface EditableProposal {
  cleanedTitle: string;
  targetFolderId: string | null;
  suggestedNewFolderPath: string | null;
  tagsText: string;
  useRedirectUrl: boolean;
}

export function DumpReviewTab({ onNotify, onRefreshBadge }: DumpReviewTabProps) {
  const [items, setItems] = useState<BookmarkMeta[]>([]);
  const [allMetasMap, setAllMetasMap] = useState<Map<string, BookmarkMeta>>(new Map());
  const [folders, setFolders] = useState<FolderNode[]>([]);
  const [edits, setEdits] = useState<Record<string, EditableProposal>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [progressText, setProgressText] = useState<string>('');
  const [trace, setTrace] = useState<LlmLiveTrace | null>(null);
  const [monitorOpen, setMonitorOpen] = useState(true);
  const [monitorTab, setMonitorTab] = useState<'stream' | 'prompt' | 'logs'>('stream');
  const [bulkApproving, setBulkApproving] = useState(false);

  const loadData = async () => {
    const settings = await getSettings();
    const [dumpId, quarantineId, metas] = await Promise.all([
      getDumpFolderId(settings),
      getQuarantineFolderId(settings),
      getAllBookmarkMetas(),
    ]);
    const folderList = await getFolderHierarchy([dumpId, quarantineId]);

    const pending = metas.filter((m) => m.status === 'pending_dump');
    const map = new Map(metas.map((m) => [m.bookmarkId, m]));

    const nextEdits: Record<string, EditableProposal> = {};
    for (const item of pending) {
      nextEdits[item.bookmarkId] = {
        cleanedTitle: item.cleanedTitle || item.originalTitle,
        targetFolderId: item.aiProposal?.targetFolderId ?? null,
        suggestedNewFolderPath: item.aiProposal?.suggestedNewFolderPath ?? null,
        tagsText: item.tags.join(', '),
        useRedirectUrl: Boolean(item.redirectUrl),
      };
    }

    setFolders(folderList);
    setAllMetasMap(map);
    setItems(pending);
    setEdits(nextEdits);
  };

  useEffect(() => {
    void loadData();

    void sendRuntimeMessage<AnalysisJobState | null>({ type: 'GET_ANALYSIS_JOB' })
      .then((job) => {
        if (job?.trace) {
          setTrace(job.trace);
        }
        if (job?.status === 'running') {
          setAnalyzing(true);
          setMonitorOpen(true);
          setProgressText(
            job.total > 0 ? `(${job.current}/${job.total}) ${job.currentTitle}` : '準備中...',
          );
        } else {
          setAnalyzing(false);
          setProgressText('');
        }
      })
      .catch(() => undefined);

    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== 'local' || !changes[ANALYSIS_JOB_KEY]) return;
      const job = changes[ANALYSIS_JOB_KEY].newValue as AnalysisJobState | undefined;
      if (!job) {
        setTrace(null);
        return;
      }

      if (job.trace) {
        setTrace(job.trace);
      }

      if (job.status === 'running') {
        setAnalyzing(true);
        setMonitorOpen(true);
        setProgressText(
          job.total > 0 ? `(${job.current}/${job.total}) ${job.currentTitle}` : '準備中...',
        );
      } else if (job.status === 'idle') {
        setAnalyzing(false);
        setProgressText('');
      } else if (job.status === 'done' || job.status === 'error') {
        setAnalyzing(false);
        setProgressText('');
        void loadData();
        onRefreshBadge();
        if (job.failedCount > 0 || job.status === 'error') {
          onNotify(
            'error',
            `${job.analyzedCount}件解析、${job.failedCount}件失敗: ${job.error ?? ''}`,
          );
        } else {
          onNotify('success', `Dump内の${job.analyzedCount}件を解析しました。`);
        }
      }
    };

    chrome.storage.onChanged.addListener(listener);
    return () => {
      chrome.storage.onChanged.removeListener(listener);
    };
  }, []);

  const handleAnalyzeDump = async () => {
    setAnalyzing(true);
    setProgressText('開始中...');
    try {
      await sendRuntimeMessage<{ started: boolean }>({ type: 'ANALYZE_DUMP' });
    } catch (err) {
      setAnalyzing(false);
      setProgressText('');
      onNotify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelAnalyze = async () => {
    try {
      await sendRuntimeMessage({ type: 'CANCEL_ANALYZE_DUMP' });
      setAnalyzing(false);
      setProgressText('');
      onNotify('success', '解析を中断しました。');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleApproveSingle = async (item: BookmarkMeta) => {
    const edit = edits[item.bookmarkId];
    if (!edit) return;
    try {
      await sendRuntimeMessage({
        type: 'APPROVE_PROPOSAL',
        bookmarkId: item.bookmarkId,
        cleanedTitle: edit.cleanedTitle,
        targetFolderId: edit.targetFolderId,
        suggestedNewFolderPath: edit.suggestedNewFolderPath,
        tags: edit.tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        useRedirectUrl: edit.useRedirectUrl,
      });
      await loadData();
      onRefreshBadge();
      onNotify('success', `「${edit.cleanedTitle}」を移動しました。`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleBulkApprove = async () => {
    if (items.length === 0) return;
    setBulkApproving(true);
    try {
      const payload = items.map((item) => {
        const edit = edits[item.bookmarkId];
        return {
          bookmarkId: item.bookmarkId,
          cleanedTitle: edit?.cleanedTitle ?? item.cleanedTitle,
          targetFolderId: edit?.targetFolderId ?? null,
          suggestedNewFolderPath: edit?.suggestedNewFolderPath ?? null,
          tags: (edit?.tagsText ?? item.tags.join(', '))
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          useRedirectUrl: edit?.useRedirectUrl ?? false,
        };
      });

      const res = await sendRuntimeMessage<{ count: number }>({
        type: 'BULK_APPROVE_PROPOSALS',
        items: payload,
      });
      await loadData();
      onRefreshBadge();
      onNotify('success', `${res.count}件を一括承認して移動しました（直前バックアップ済）。`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBulkApproving(false);
    }
  };

  const handleDelete = async (bookmarkId: string) => {
    await deleteBookmarkAndMeta(bookmarkId);
    await loadData();
    onRefreshBadge();
    onNotify('success', 'ブックマークを削除しました。');
  };

  const updateEdit = (bookmarkId: string, patch: Partial<EditableProposal>) => {
    setEdits((prev) => ({
      ...prev,
      [bookmarkId]: {
        ...prev[bookmarkId],
        ...patch,
      },
    }));
  };

  return (
    <div className="space-y-3">
      {/* アクションバー */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={analyzing}
          onClick={() => void handleAnalyzeDump()}
          className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {analyzing ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4 shrink-0" />
          )}
          <span className="truncate">
            {analyzing ? `解析中 ${progressText}` : 'Dumpを解析'}
          </span>
        </button>

        {analyzing && (
          <button
            type="button"
            onClick={() => void handleCancelAnalyze()}
            className="flex shrink-0 items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-rose-700"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            中断
          </button>
        )}

        <button
          type="button"
          disabled={bulkApproving || items.length === 0}
          onClick={() => void handleBulkApprove()}
          className="flex shrink-0 items-center gap-1 rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
        >
          <CheckCheck className="h-4 w-4" />
          一括承認 ({items.length})
        </button>
      </div>

      {/* ローカルLLM 通信モニター */}
      {trace && (
        <div className="overflow-hidden rounded-lg border border-slate-700 bg-slate-900 text-slate-100">
          <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1.5">
            <button
              type="button"
              onClick={() => setMonitorOpen((v) => !v)}
              className="flex items-center gap-1.5 text-left text-[11px] font-semibold"
            >
              <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              <span>LLM 通信モニター</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal text-slate-300">
                {trace.model}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                  analyzing
                    ? 'bg-emerald-950 text-emerald-300'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {analyzing && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                )}
                {trace.stage}
              </span>
              {monitorOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>
            {!analyzing && (
              <button
                type="button"
                onClick={() => {
                  setTrace(null);
                  void chrome.storage.local.remove(ANALYSIS_JOB_KEY);
                }}
                className="text-[10px] text-slate-400 hover:text-slate-200"
              >
                クリア
              </button>
            )}
          </div>

          {monitorOpen && (
            <div>
              <div className="flex border-b border-slate-800 bg-slate-950/60 px-2 pt-1 text-[10px]">
                <button
                  type="button"
                  onClick={() => setMonitorTab('stream')}
                  className={`border-b-2 px-2 py-1 font-medium ${
                    monitorTab === 'stream'
                      ? 'border-emerald-400 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  受信ストリーム
                </button>
                <button
                  type="button"
                  onClick={() => setMonitorTab('prompt')}
                  className={`border-b-2 px-2 py-1 font-medium ${
                    monitorTab === 'prompt'
                      ? 'border-emerald-400 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  送信プロンプト
                </button>
                <button
                  type="button"
                  onClick={() => setMonitorTab('logs')}
                  className={`border-b-2 px-2 py-1 font-medium ${
                    monitorTab === 'logs'
                      ? 'border-emerald-400 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  実行ログ ({trace.logs.length})
                </button>
              </div>

              <div className="max-h-48 overflow-y-auto p-2.5 font-mono text-[11px] leading-relaxed">
                {monitorTab === 'stream' && (
                  <div className="space-y-2 whitespace-pre-wrap break-words">
                    {trace.thinkingText && (
                      <div className="rounded border border-slate-700 bg-slate-800/60 p-2 text-slate-400">
                        <div className="mb-1 text-[10px] font-semibold text-slate-500">
                          [Thinking]
                        </div>
                        {trace.thinkingText}
                      </div>
                    )}
                    {trace.responseText ? (
                      <div className="text-emerald-300">{trace.responseText}</div>
                    ) : (
                      <div className="text-slate-500">
                        {analyzing ? '応答を待機中...' : '（受信データなし）'}
                      </div>
                    )}
                  </div>
                )}

                {monitorTab === 'prompt' && (
                  <pre className="whitespace-pre-wrap break-words text-slate-300">
                    {trace.promptText || '（まだ送信されていません）'}
                  </pre>
                )}

                {monitorTab === 'logs' && (
                  <ul className="space-y-1">
                    {trace.logs.map((log, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="shrink-0 text-slate-500">{log.time}</span>
                        <span
                          className={
                            log.level === 'error'
                              ? 'text-rose-400'
                              : log.level === 'warn'
                                ? 'text-amber-300'
                                : 'text-slate-200'
                          }
                        >
                          {log.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
          承認待ちのDumpアイテムはありません。
          <br />
          「Dumpを解析」を押すとDumpフォルダ内のブックマークをAIが解析します。
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const edit = edits[item.bookmarkId];
            if (!edit) return null;

            const duplicateIds = item.aiProposal?.duplicateBookmarkIds ?? [];
            const similarIds = item.aiProposal?.similarBookmarkIds ?? [];

            return (
              <div
                key={item.bookmarkId}
                className="rounded-lg border border-slate-200 bg-white p-3 shadow-xs"
              >
                {/* 警告バッジ群 */}
                <div className="mb-2 flex flex-wrap gap-1">
                  {duplicateIds.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                      <AlertTriangle className="h-3 w-3" />
                      重複あり ({duplicateIds.length}件)
                    </span>
                  )}
                  {similarIds.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                      類似記事あり: {allMetasMap.get(similarIds[0])?.cleanedTitle ?? '既存記事'}
                    </span>
                  )}
                  {item.aiProposal?.manualReview && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                      本文抽出不可（タイトル推論）
                    </span>
                  )}
                  {item.redirectUrl && (
                    <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] text-sky-700">
                      移転先あり
                    </span>
                  )}
                </div>

                {/* タイトル編集 */}
                <input
                  type="text"
                  value={edit.cleanedTitle}
                  onChange={(e) =>
                    updateEdit(item.bookmarkId, { cleanedTitle: e.target.value })
                  }
                  className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
                />
                <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-500">
                  <span className="truncate">{item.url}</span>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-indigo-600 hover:text-indigo-800"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                {/* 3行要約 */}
                {item.summary.length > 0 && (
                  <ul className="mt-2 space-y-1 rounded bg-slate-50 p-2 text-[11px] text-slate-700">
                    {item.summary.map((line, idx) => (
                      <li key={idx} className="flex gap-1.5">
                        <span className="text-indigo-500">•</span>
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* タグ編集 */}
                <div className="mt-2">
                  <label className="block text-[10px] font-medium text-slate-500">
                    タグ（カンマ区切り）
                  </label>
                  <input
                    type="text"
                    value={edit.tagsText}
                    onChange={(e) =>
                      updateEdit(item.bookmarkId, { tagsText: e.target.value })
                    }
                    className="mt-0.5 w-full rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
                  />
                </div>

                {/* 移動先フォルダ選択 */}
                <div className="mt-2 space-y-1">
                  <label className="block text-[10px] font-medium text-slate-500">
                    移動先フォルダ（確信度:{' '}
                    {Math.round((item.aiProposal?.confidence ?? 0) * 100)}%）
                  </label>
                  <select
                    value={edit.targetFolderId ?? '__NEW__'}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateEdit(item.bookmarkId, {
                        targetFolderId: val === '__NEW__' ? null : val,
                      });
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                  >
                    <option value="__NEW__">＋ 新規フォルダを作成</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.path}
                      </option>
                    ))}
                  </select>

                  {edit.targetFolderId === null && (
                    <div className="flex items-center gap-1">
                      <FolderPlus className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                      <input
                        type="text"
                        placeholder="新規フォルダパス（例: 開発/AI）"
                        value={edit.suggestedNewFolderPath ?? ''}
                        onChange={(e) =>
                          updateEdit(item.bookmarkId, {
                            suggestedNewFolderPath: e.target.value,
                          })
                        }
                        className="w-full rounded border border-indigo-200 bg-indigo-50/40 px-2 py-1 text-xs text-slate-800"
                      />
                    </div>
                  )}

                  {item.aiProposal?.reason && (
                    <p className="text-[11px] text-slate-500">
                      理由: {item.aiProposal.reason}
                    </p>
                  )}
                </div>

                {/* 操作ボタン */}
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.bookmarkId)}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    削除
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleApproveSingle(item)}
                    className="flex items-center gap-1 rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    <Check className="h-3.5 w-3.5" />
                    承認して移動
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
