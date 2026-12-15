import { useEffect, useState } from 'react';
import { BookmarkCheck, FolderArchive, PanelRightOpen, Sparkles } from 'lucide-react';
import { sendRuntimeMessage } from '../lib/runtimeClient';
import { getSettings } from '../lib/settings';
import { getArchivableTabs } from '../lib/tabArchive';
import type { TabArchiveResult } from '../types';

export function App() {
  const [archivableCount, setArchivableCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [deadCount, setDeadCount] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStatus = async () => {
    try {
      const settings = await getSettings();
      const [tabsInfo, summary] = await Promise.all([
        getArchivableTabs(settings),
        sendRuntimeMessage<{ pendingCount: number; deadCount: number }>({
          type: 'GET_STATUS_SUMMARY',
        }),
      ]);
      setArchivableCount(tabsInfo.targetTabs.length);
      setPendingCount(summary.pendingCount);
      setDeadCount(summary.deadCount);
    } catch {
      // 初期化エラーは無視
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleArchiveTabs = async () => {
    setBusy(true);
    try {
      const res = await sendRuntimeMessage<TabArchiveResult>({ type: 'ARCHIVE_TABS' });
      setMessage(
        `${res.archivedCount}件をDumpへ退避（重複スキップ: ${res.duplicateSkippedCount}件）`,
      );
      await loadStatus();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyzeDump = async () => {
    setBusy(true);
    try {
      const res = await sendRuntimeMessage<{ started: boolean }>({
        type: 'ANALYZE_DUMP',
      });
      setMessage(
        res.started
          ? 'Dumpの解析をバックグラウンドで開始しました。'
          : '現在Dumpを解析中です。',
      );
      await loadStatus();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenSidePanel = async () => {
    const win = await chrome.windows.getCurrent();
    if (win.id !== undefined) {
      await chrome.sidePanel.open({ windowId: win.id });
      window.close();
    }
  };

  return (
    <div className="w-72 bg-slate-50 p-3 text-slate-900">
      <div className="flex items-center gap-1.5 border-b border-slate-200 pb-2">
        <BookmarkCheck className="h-4 w-4 text-indigo-600" />
        <h1 className="text-xs font-bold text-slate-800">AI Smart Bookmark</h1>
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-2 text-center">
        <div className="rounded border border-indigo-200 bg-indigo-50 p-2">
          <div className="text-[10px] text-indigo-600">Dump承認待ち</div>
          <div className="text-base font-bold text-indigo-700">{pendingCount}</div>
        </div>
        <div className="rounded border border-rose-200 bg-rose-50 p-2">
          <div className="text-[10px] text-rose-600">リンク切れ</div>
          <div className="text-base font-bold text-rose-700">{deadCount}</div>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        <button
          type="button"
          disabled={busy || archivableCount === 0}
          onClick={() => void handleArchiveTabs()}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <FolderArchive className="h-4 w-4" />
          現在のウィンドウのタブをDumpへ退避 ({archivableCount})
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleAnalyzeDump()}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" />
          Dumpを今すぐ解析
        </button>

        <button
          type="button"
          onClick={() => void handleOpenSidePanel()}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          <PanelRightOpen className="h-4 w-4" />
          サイドパネルを開く
        </button>
      </div>

      {message && (
        <p className="mt-2.5 rounded bg-slate-200/70 p-2 text-[11px] text-slate-700">
          {message}
        </p>
      )}
    </div>
  );
}
