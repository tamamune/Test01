import { useEffect, useState } from 'react';
import {
  BookOpen,
  Clock,
  ExternalLink,
  FolderArchive,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { getAllBookmarkMetas } from '../../lib/db';
import { getSettings } from '../../lib/settings';
import { getTabArchiveSessions, reopenTabArchiveSession } from '../../lib/tabArchive';
import {
  deleteBookmarkAndMeta,
  getTsundokuItems,
  openTsundokuItem,
  snoozeTsundokuItem,
} from '../../lib/tsundoku';
import type { BookmarkMeta, TabArchiveSession, TsundokuItem } from '../../types';

interface HomeTabProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
  onRefreshBadge: () => void;
}

export function HomeTab({ onNotify, onRefreshBadge }: HomeTabProps) {
  const [metas, setMetas] = useState<BookmarkMeta[]>([]);
  const [tsundoku, setTsundoku] = useState<TsundokuItem[]>([]);
  const [sessions, setSessions] = useState<TabArchiveSession[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    setLoading(true);
    try {
      const settings = await getSettings();
      const [allMetas, tsundokuItems, archiveSessions] = await Promise.all([
        getAllBookmarkMetas(),
        getTsundokuItems(settings, 5),
        getTabArchiveSessions(),
      ]);
      setMetas(allMetas);
      setTsundoku(tsundokuItems);
      setSessions(archiveSessions);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const totalCount = metas.length;
  const pendingCount = metas.filter((m) => m.status === 'pending_dump').length;
  const deadCount = metas.filter((m) => m.status === 'dead_link').length;
  const movedCount = metas.filter((m) => m.status === 'moved').length;

  const handleOpenTsundoku = async (item: TsundokuItem) => {
    await openTsundokuItem(item.bookmarkId, item.url);
    setTsundoku((prev) => prev.filter((t) => t.bookmarkId !== item.bookmarkId));
  };

  const handleSnooze = async (item: TsundokuItem) => {
    await snoozeTsundokuItem(item.bookmarkId, 7);
    setTsundoku((prev) => prev.filter((t) => t.bookmarkId !== item.bookmarkId));
    onNotify('success', '7日間スヌーズしました。');
  };

  const handleDeleteTsundoku = async (item: TsundokuItem) => {
    await deleteBookmarkAndMeta(item.bookmarkId);
    setTsundoku((prev) => prev.filter((t) => t.bookmarkId !== item.bookmarkId));
    onRefreshBadge();
    onNotify('success', 'ブックマークを削除しました。');
  };

  const handleReopenSession = async (sessionTag: string) => {
    const count = await reopenTabArchiveSession(sessionTag);
    onNotify('success', `${count}件のタブを再展開しました。`);
  };

  return (
    <div className="space-y-4">
      {/* 統計サマリー */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-xs text-slate-500">管理中ブックマーク</div>
          <div className="mt-1 text-xl font-bold text-slate-800">{totalCount}</div>
        </div>
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
          <div className="text-xs text-indigo-600">Dump承認待ち</div>
          <div className="mt-1 text-xl font-bold text-indigo-700">{pendingCount}</div>
        </div>
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
          <div className="text-xs text-rose-600">リンク切れ</div>
          <div className="mt-1 text-xl font-bold text-rose-700">{deadCount}</div>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
          <div className="text-xs text-amber-700">サイト移転検知</div>
          <div className="mt-1 text-xl font-bold text-amber-800">{movedCount}</div>
        </div>
      </div>

      {/* 積読ピックアップ */}
      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <BookOpen className="h-4 w-4 text-indigo-600" />
            積読ピックアップ
          </h2>
          <button
            type="button"
            onClick={() => void loadData()}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            再抽出
          </button>
        </div>

        {tsundoku.length === 0 ? (
          <p className="py-3 text-center text-xs text-slate-500">
            未アクセスの積読アイテムはありません。
          </p>
        ) : (
          <ul className="space-y-2">
            {tsundoku.map((item) => (
              <li
                key={item.bookmarkId}
                className="rounded border border-slate-100 bg-slate-50 p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-slate-800">
                      {item.title}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {item.url}
                    </div>
                  </div>
                  <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                    {item.daysElapsed}日経過
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleOpenTsundoku(item)}
                    className="flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
                  >
                    <ExternalLink className="h-3 w-3" />
                    今開く
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSnooze(item)}
                    className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100"
                  >
                    <Clock className="h-3 w-3" />
                    あとで
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTsundoku(item)}
                    className="ml-auto flex items-center gap-1 rounded px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    削除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 退避したタブ群 */}
      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
          <FolderArchive className="h-4 w-4 text-emerald-600" />
          退避したタブ群
        </h2>
        {sessions.length === 0 ? (
          <p className="py-2 text-center text-xs text-slate-500">
            退避されたタブセッションはまだありません。
          </p>
        ) : (
          <ul className="space-y-2">
            {sessions.slice(0, 5).map((session) => (
              <li
                key={session.sessionTag}
                className="flex items-center justify-between rounded border border-slate-100 bg-slate-50 px-2.5 py-2"
              >
                <div>
                  <div className="text-xs font-medium text-slate-800">
                    {session.createdAtLabel}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {session.items.length}件のタブ
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleReopenSession(session.sessionTag)}
                  className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                >
                  まとめて再展開
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
