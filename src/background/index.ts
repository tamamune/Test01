import {
  analyzeDumpFolder,
  analyzeSingleBookmark,
  approveProposal,
  bulkApproveProposals,
} from '../lib/analyzer';
import { getDumpFolderId, getFolderHierarchy, getQuarantineFolderId } from '../lib/bookmarks';
import { deleteBookmarkMeta, getAllBookmarkMetas } from '../lib/db';
import { listOllamaModels } from '../lib/ollama';
import { getSettings } from '../lib/settings';
import { createSnapshot, restoreSnapshot } from '../lib/snapshots';
import { archiveCurrentWindowTabs } from '../lib/tabArchive';
import type { AnalysisJobState, RuntimeMessage } from '../types';
import {
  applyMovedUrl,
  quarantineAllDeadLinks,
  quarantineDeadLink,
  runHealthCheckBatch,
} from './healthCheck';

const HEALTH_CHECK_ALARM = 'health-check-alarm';
const DAILY_SNAPSHOT_ALARM = 'daily-snapshot-alarm';
const ANALYSIS_JOB_KEY = 'analysis_job_state';

let isAnalyzingDump = false;

async function setAnalysisJobState(state: AnalysisJobState): Promise<void> {
  await chrome.storage.local.set({ [ANALYSIS_JOB_KEY]: state });
}

function startDumpAnalysisJob(): boolean {
  if (isAnalyzingDump) {
    return false;
  }
  isAnalyzingDump = true;

  void (async () => {
    try {
      await setAnalysisJobState({
        status: 'running',
        total: 0,
        current: 0,
        currentTitle: '準備中...',
        analyzedCount: 0,
        failedCount: 0,
        updatedAt: Date.now(),
      });

      const res = await analyzeDumpFolder(async (info) => {
        await setAnalysisJobState({
          status: 'running',
          total: info.total,
          current: info.current,
          currentTitle: info.title,
          analyzedCount: info.analyzedCount,
          failedCount: info.failedCount,
          updatedAt: Date.now(),
        });
      });

      await setAnalysisJobState({
        status: res.failedCount > 0 && res.analyzedCount === 0 ? 'error' : 'done',
        total: res.analyzedCount + res.failedCount,
        current: res.analyzedCount + res.failedCount,
        currentTitle: '',
        analyzedCount: res.analyzedCount,
        failedCount: res.failedCount,
        error: res.errors[0],
        updatedAt: Date.now(),
      });
    } catch (err) {
      await setAnalysisJobState({
        status: 'error',
        total: 0,
        current: 0,
        currentTitle: '',
        analyzedCount: 0,
        failedCount: 0,
        error: err instanceof Error ? err.message : String(err),
        updatedAt: Date.now(),
      });
    } finally {
      isAnalyzingDump = false;
    }
  })();

  return true;
}

/**
 * タブ一括退避中は onCreated での自動解析を一時抑制するフラグ
 */
let isBulkArchivingTabs = false;

async function ensureAlarmsAndFolders(): Promise<void> {
  const settings = await getSettings();
  await getDumpFolderId(settings);

  const existingHealth = await chrome.alarms.get(HEALTH_CHECK_ALARM);
  if (!existingHealth) {
    chrome.alarms.create(HEALTH_CHECK_ALARM, {
      periodInMinutes: settings.healthCheckIntervalHours * 60,
    });
  }

  const existingSnap = await chrome.alarms.get(DAILY_SNAPSHOT_ALARM);
  if (!existingSnap) {
    chrome.alarms.create(DAILY_SNAPSHOT_ALARM, {
      periodInMinutes: 24 * 60,
    });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarmsAndFolders();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureAlarmsAndFolders();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEALTH_CHECK_ALARM) {
    void runHealthCheckBatch();
  } else if (alarm.name === DAILY_SNAPSHOT_ALARM) {
    void createSnapshot('daily_auto');
  }
});

// Dumpフォルダへの新規ブックマーク追加時に自動キューイング・解析
chrome.bookmarks.onCreated.addListener((_id, bookmark) => {
  if (isBulkArchivingTabs || !bookmark.url) return;

  void (async () => {
    const settings = await getSettings();
    if (!settings.autoQueueOnCreate) return;

    const dumpFolderId = await getDumpFolderId(settings);
    if (bookmark.parentId !== dumpFolderId) return;

    const quarantineId = await getQuarantineFolderId(settings);
    const [folders, existingMetas] = await Promise.all([
      getFolderHierarchy([dumpFolderId, quarantineId]),
      getAllBookmarkMetas(),
    ]);

    await analyzeSingleBookmark(bookmark, settings, folders, existingMetas).catch(
      (err) => {
        console.error('自動解析エラー:', err);
      },
    );
  })();
});

// ブックマーク削除時に IndexedDB のメタデータも同期削除
chrome.bookmarks.onRemoved.addListener((id) => {
  void deleteBookmarkMeta(id);
});

chrome.runtime.onMessage.addListener(
  (message: RuntimeMessage, _sender, sendResponse) => {
    // EXTRACT_HTML は Offscreen Document 側で処理するためスキップ
    if (message.type === 'EXTRACT_HTML') {
      return false;
    }

    void (async () => {
      try {
        switch (message.type) {
          case 'ANALYZE_DUMP': {
            const started = startDumpAnalysisJob();
            sendResponse({ ok: true, data: { started } });
            break;
          }
          case 'ANALYZE_SINGLE': {
            const [nodes, settings] = await Promise.all([
              chrome.bookmarks.get(message.bookmarkId),
              getSettings(),
            ]);
            const node = nodes[0];
            if (!node || !node.url) {
              throw new Error('対象のブックマークが見つかりません。');
            }
            const dumpId = await getDumpFolderId(settings);
            const quarantineId = await getQuarantineFolderId(settings);
            const [folders, metas] = await Promise.all([
              getFolderHierarchy([dumpId, quarantineId]),
              getAllBookmarkMetas(),
            ]);
            const meta = await analyzeSingleBookmark(node, settings, folders, metas);
            sendResponse({ ok: true, data: meta });
            break;
          }
          case 'APPROVE_PROPOSAL': {
            await approveProposal(message);
            sendResponse({ ok: true });
            break;
          }
          case 'BULK_APPROVE_PROPOSALS': {
            const count = await bulkApproveProposals(message.items);
            sendResponse({ ok: true, data: { count } });
            break;
          }
          case 'TEST_OLLAMA': {
            const models = await listOllamaModels(message.endpoint);
            sendResponse({ ok: true, data: { models } });
            break;
          }
          case 'RUN_HEALTH_CHECK': {
            const res = await runHealthCheckBatch();
            sendResponse({ ok: true, data: res });
            break;
          }
          case 'QUARANTINE_DEAD_LINK': {
            await quarantineDeadLink(message.bookmarkId);
            sendResponse({ ok: true });
            break;
          }
          case 'QUARANTINE_ALL_DEAD_LINKS': {
            const count = await quarantineAllDeadLinks();
            sendResponse({ ok: true, data: { count } });
            break;
          }
          case 'APPLY_MOVED_URL': {
            await applyMovedUrl(message.bookmarkId, message.newUrl);
            sendResponse({ ok: true });
            break;
          }
          case 'CREATE_SNAPSHOT': {
            const snap = await createSnapshot(message.reason, message.label);
            sendResponse({ ok: true, data: snap });
            break;
          }
          case 'RESTORE_SNAPSHOT': {
            await restoreSnapshot(message.snapshotId);
            sendResponse({ ok: true });
            break;
          }
          case 'ARCHIVE_TABS': {
            isBulkArchivingTabs = true;
            try {
              const settings = await getSettings();
              const res = await archiveCurrentWindowTabs(settings);
              sendResponse({ ok: true, data: res });
            } finally {
              isBulkArchivingTabs = false;
            }
            break;
          }
          case 'GET_STATUS_SUMMARY': {
            const metas = await getAllBookmarkMetas();
            const pendingCount = metas.filter((m) => m.status === 'pending_dump').length;
            const deadCount = metas.filter((m) => m.status === 'dead_link').length;
            const movedCount = metas.filter((m) => m.status === 'moved').length;
            sendResponse({
              ok: true,
              data: {
                totalCount: metas.length,
                pendingCount,
                deadCount,
                movedCount,
              },
            });
            break;
          }
        }
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: errorMessage });
      }
    })();

    return true;
  },
);
