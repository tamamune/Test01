import { useEffect, useRef, useState } from 'react';
import { Download, History, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import { deleteSnapshot, getAllSnapshots } from '../../lib/db';
import { sendRuntimeMessage } from '../../lib/runtimeClient';
import { importSnapshotFromJson } from '../../lib/snapshots';
import type { BookmarkSnapshot } from '../../types';

interface SnapshotsTabProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
  onRefreshBadge: () => void;
}

export function SnapshotsTab({ onNotify, onRefreshBadge }: SnapshotsTabProps) {
  const [snapshots, setSnapshots] = useState<BookmarkSnapshot[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const list = await getAllSnapshots();
    setSnapshots(list);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async () => {
    try {
      await sendRuntimeMessage({ type: 'CREATE_SNAPSHOT', reason: 'manual' });
      await load();
      onNotify('success', 'スナップショットを作成しました。');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRestore = async (snap: BookmarkSnapshot) => {
    try {
      await sendRuntimeMessage({ type: 'RESTORE_SNAPSHOT', snapshotId: snap.id });
      await load();
      onRefreshBadge();
      onNotify('success', `「${snap.label}」から復元しました。`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleExport = (snap: BookmarkSnapshot) => {
    const blob = new Blob([JSON.stringify(snap, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bookmark-snapshot-${snap.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importSnapshotFromJson(text);
      await load();
      onNotify('success', 'JSONスナップショットをインポートしました。');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    } finally {
      e.target.value = '';
    }
  };

  const handleDelete = async (id: string) => {
    await deleteSnapshot(id);
    await load();
    onNotify('success', 'スナップショットを削除しました。');
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void handleCreate()}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          <Save className="h-4 w-4" />
          今すぐバックアップ
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Upload className="h-4 w-4" />
          JSON読込
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          onChange={(e) => void handleImport(e)}
          className="hidden"
        />
      </div>

      <p className="text-[11px] text-slate-500">
        最大10世代を保持します。復元時は直前の状態も自動バックアップされます。
      </p>

      {snapshots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
          スナップショットはまだありません。
        </div>
      ) : (
        <ul className="space-y-2">
          {snapshots.map((snap) => (
            <li
              key={snap.id}
              className="rounded-lg border border-slate-200 bg-white p-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-xs font-semibold text-slate-800">
                  <History className="h-3.5 w-3.5 text-indigo-500" />
                  {snap.label}
                </span>
                <span className="text-[11px] text-slate-500">
                  {snap.bookmarkCount}件
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {new Date(snap.createdAt).toLocaleString('ja-JP')}
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleRestore(snap)}
                  className="flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                >
                  <RotateCcw className="h-3 w-3" />
                  復元
                </button>
                <button
                  type="button"
                  onClick={() => handleExport(snap)}
                  className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3 w-3" />
                  JSON出力
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(snap.id)}
                  className="ml-auto rounded p-1 text-slate-400 hover:text-rose-600"
                  title="削除"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
