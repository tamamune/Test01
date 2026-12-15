import { useEffect, useState } from 'react';
import {
  BookmarkCheck,
  FolderArchive,
  History,
  Home,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { sendRuntimeMessage } from '../lib/runtimeClient';
import type { TabArchiveResult } from '../types';
import { DumpReviewTab } from './components/DumpReviewTab';
import { HomeTab } from './components/HomeTab';
import { MaintenanceTab } from './components/MaintenanceTab';
import { SearchTab } from './components/SearchTab';
import { SettingsTab } from './components/SettingsTab';
import { SnapshotsTab } from './components/SnapshotsTab';

type TabKey = 'home' | 'dump' | 'search' | 'maintenance' | 'snapshots' | 'settings';

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [pendingCount, setPendingCount] = useState(0);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const refreshBadge = async () => {
    try {
      const summary = await sendRuntimeMessage<{ pendingCount: number }>({
        type: 'GET_STATUS_SUMMARY',
      });
      setPendingCount(summary.pendingCount);
    } catch {
      // 初期化直後などは無視
    }
  };

  useEffect(() => {
    void refreshBadge();
  }, []);

  const notify = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
  };

  const handleArchiveTabs = async () => {
    try {
      const res = await sendRuntimeMessage<TabArchiveResult>({ type: 'ARCHIVE_TABS' });
      await refreshBadge();
      notify(
        'success',
        `${res.archivedCount}件をDumpへ退避しました（重複スキップ: ${res.duplicateSkippedCount}、除外: ${res.excludedCount}）。`,
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const tabs: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    { key: 'home', label: 'ホーム', icon: <Home className="h-3.5 w-3.5" /> },
    { key: 'dump', label: 'Dump', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { key: 'search', label: '検索', icon: <Search className="h-3.5 w-3.5" /> },
    { key: 'maintenance', label: '保守', icon: <ShieldAlert className="h-3.5 w-3.5" /> },
    { key: 'snapshots', label: '復元', icon: <History className="h-3.5 w-3.5" /> },
    { key: 'settings', label: '設定', icon: <Settings className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {/* ヘッダー */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BookmarkCheck className="h-4 w-4 text-indigo-600" />
            <h1 className="text-sm font-bold text-slate-800">AI Smart Bookmark</h1>
          </div>
          <button
            type="button"
            onClick={() => void handleArchiveTabs()}
            className="flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
            title="現在のウィンドウのタブをDumpへ退避"
          >
            <FolderArchive className="h-3.5 w-3.5" />
            タブ退避
          </button>
        </div>

        {/* タブナビゲーション */}
        <nav className="mt-2 grid grid-cols-6 gap-1">
          {tabs.map((t) => {
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium transition ${
                  active
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.key === 'dump' && pendingCount > 0 && (
                  <span className="absolute top-0.5 right-1 rounded-full bg-indigo-600 px-1 text-[9px] font-bold text-white">
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* 通知バナー */}
      {notice && (
        <div
          className={`mx-3 mt-2 flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-xs ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* メインコンテンツ */}
      <main className="flex-1 p-3">
        {activeTab === 'home' && (
          <HomeTab onNotify={notify} onRefreshBadge={() => void refreshBadge()} />
        )}
        {activeTab === 'dump' && (
          <DumpReviewTab onNotify={notify} onRefreshBadge={() => void refreshBadge()} />
        )}
        {activeTab === 'search' && (
          <SearchTab onNotify={notify} onRefreshBadge={() => void refreshBadge()} />
        )}
        {activeTab === 'maintenance' && (
          <MaintenanceTab onNotify={notify} onRefreshBadge={() => void refreshBadge()} />
        )}
        {activeTab === 'snapshots' && (
          <SnapshotsTab onNotify={notify} onRefreshBadge={() => void refreshBadge()} />
        )}
        {activeTab === 'settings' && <SettingsTab onNotify={notify} />}
      </main>
    </div>
  );
}
