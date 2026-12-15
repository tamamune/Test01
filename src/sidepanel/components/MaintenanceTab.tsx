import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  FolderOutput,
  Loader2,
  Trash2,
} from 'lucide-react';
import { getAllBookmarkMetas } from '../../lib/db';
import { sendRuntimeMessage } from '../../lib/runtimeClient';
import { deleteBookmarkAndMeta } from '../../lib/tsundoku';
import type { BookmarkMeta } from '../../types';

interface MaintenanceTabProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
  onRefreshBadge: () => void;
}

export function MaintenanceTab({ onNotify, onRefreshBadge }: MaintenanceTabProps) {
  const [deadLinks, setDeadLinks] = useState<BookmarkMeta[]>([]);
  const [movedLinks, setMovedLinks] = useState<BookmarkMeta[]>([]);
  const [checking, setChecking] = useState(false);

  const load = async () => {
    const metas = await getAllBookmarkMetas();
    setDeadLinks(metas.filter((m) => m.status === 'dead_link'));
    setMovedLinks(metas.filter((m) => m.status === 'moved' && m.redirectUrl));
  };

  useEffect(() => {
    void load();
  }, []);

  const handleRunCheck = async () => {
    setChecking(true);
    try {
      const res = await sendRuntimeMessage<{
        checkedCount: number;
        deadCount: number;
        movedCount: number;
      }>({ type: 'RUN_HEALTH_CHECK' });
      await load();
      onRefreshBadge();
      onNotify(
        'success',
        `${res.checkedCount}件チェック完了（リンク切れ: ${res.deadCount}、移転: ${res.movedCount}）`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleQuarantineOne = async (bookmarkId: string) => {
    await sendRuntimeMessage({ type: 'QUARANTINE_DEAD_LINK', bookmarkId });
    onNotify('success', '隔離フォルダへ移動しました。');
  };

  const handleQuarantineAll = async () => {
    const res = await sendRuntimeMessage<{ count: number }>({
      type: 'QUARANTINE_ALL_DEAD_LINKS',
    });
    onNotify('success', `${res.count}件を隔離フォルダへ移動しました。`);
  };

  const handleApplyMoved = async (item: BookmarkMeta) => {
    if (!item.redirectUrl) return;
    await sendRuntimeMessage({
      type: 'APPLY_MOVED_URL',
      bookmarkId: item.bookmarkId,
      newUrl: item.redirectUrl,
    });
    await load();
    onRefreshBadge();
    onNotify('success', '移転先URLへ更新しました。');
  };

  const handleDelete = async (bookmarkId: string) => {
    await deleteBookmarkAndMeta(bookmarkId);
    await load();
    onRefreshBadge();
    onNotify('success', '削除しました。');
  };

  return (
    <div className="space-y-4">
      <button
        type="button"
        disabled={checking}
        onClick={() => void handleRunCheck()}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
      >
        {checking ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Activity className="h-4 w-4" />
        )}
        {checking ? '死活チェック実行中...' : '今すぐ20件チェック'}
      </button>

      {/* リンク切れ */}
      <section className="rounded-lg border border-rose-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-rose-700">
            リンク切れ ({deadLinks.length})
          </h2>
          {deadLinks.length > 0 && (
            <button
              type="button"
              onClick={() => void handleQuarantineAll()}
              className="flex items-center gap-1 rounded bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
            >
              <FolderOutput className="h-3 w-3" />
              一括隔離
            </button>
          )}
        </div>
        {deadLinks.length === 0 ? (
          <p className="text-xs text-slate-500">リンク切れはありません。</p>
        ) : (
          <ul className="space-y-2">
            {deadLinks.map((item) => (
              <li
                key={item.bookmarkId}
                className="rounded border border-rose-100 bg-rose-50/40 p-2"
              >
                <div className="truncate text-xs font-medium text-slate-800">
                  {item.cleanedTitle}
                </div>
                <div className="truncate text-[11px] text-slate-500">{item.url}</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleQuarantineOne(item.bookmarkId)}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                  >
                    隔離フォルダへ移動
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.bookmarkId)}
                    className="ml-auto flex items-center gap-1 text-[11px] text-rose-600 hover:underline"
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

      {/* サイト移転 */}
      <section className="rounded-lg border border-amber-200 bg-white p-3">
        <h2 className="mb-2 text-xs font-semibold text-amber-800">
          サイト移転検知 ({movedLinks.length})
        </h2>
        {movedLinks.length === 0 ? (
          <p className="text-xs text-slate-500">移転が検知されたサイトはありません。</p>
        ) : (
          <ul className="space-y-2">
            {movedLinks.map((item) => (
              <li
                key={item.bookmarkId}
                className="rounded border border-amber-100 bg-amber-50/40 p-2"
              >
                <div className="truncate text-xs font-medium text-slate-800">
                  {item.cleanedTitle}
                </div>
                <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-500">
                  <span className="truncate">{item.url}</span>
                  <ArrowRight className="h-3 w-3 shrink-0" />
                  <span className="truncate font-medium text-amber-800">
                    {item.redirectUrl}
                  </span>
                </div>
                <div className="mt-1.5">
                  <button
                    type="button"
                    onClick={() => void handleApplyMoved(item)}
                    className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                  >
                    新URLへ更新
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
