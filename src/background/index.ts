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
import type { AnalysisJobState, LlmLiveTrace, RuntimeMessage } from '../types';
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
let currentAbortController: AbortController | null = null;

async function setAnalysisJobState(state: AnalysisJobState): Promise<void> {
  await chrome.storage.local.set({ [ANALYSIS_JOB_KEY]: state });
}

function formatLogTime(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function startDumpAnalysisJob(): boolean {
  if (isAnalyzingDump) {
    return false;
  }
  isAnalyzingDump = true;
  currentAbortController = new AbortController();
  const signal = currentAbortController.signal;

  void (async () => {
    const settings = await getSettings();
    const trace: LlmLiveTrace = {
      model: settings.ollamaModel,
      endpoint: settings.ollamaEndpoint,
      stage: '準備中',
      promptText: '',
      thinkingText: '',
      responseText: '',
      logs: [{ time: formatLogTime(), level: 'info', message: 'Dump解析ジョブを開始しました' }],
    };

    let currentJob: AnalysisJobState = {
      status: 'running',
      total: 0,
      current: 0,
      currentTitle: '準備中...',
      analyzedCount: 0,
      failedCount: 0,
      updatedAt: Date.now(),
      trace,
    };

    let lastFlushAt = 0;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushState = async (immediate = false) => {
      currentJob = {
        ...currentJob,
        updatedAt: Date.now(),
        trace: {
          ...trace,
          logs: [...trace.logs],
        },
      };

      if (immediate) {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        lastFlushAt = Date.now();
        await setAnalysisJobState(currentJob);
        return;
      }

      const elapsed = Date.now() - lastFlushAt;
      if (elapsed >= 180) {
        lastFlushAt = Date.now();
        await setAnalysisJobState(currentJob);
      } else if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          lastFlushAt = Date.now();
          void setAnalysisJobState({
            ...currentJob,
            updatedAt: Date.now(),
            trace: {
              ...trace,
              logs: [...trace.logs],
            },
          });
        }, 180 - elapsed);
      }
    };

    const pushLog = (level: 'info' | 'warn' | 'error', message: string) => {
      trace.logs.push({ time: formatLogTime(), level, message });
      if (trace.logs.length > 50) {
        trace.logs.shift();
      }
    };

    try {
      await flushState(true);

      const res = await analyzeDumpFolder(
        async (info) => {
          currentJob.total = info.total;
          currentJob.current = info.current;
          currentJob.currentTitle = info.title;
          currentJob.analyzedCount = info.analyzedCount;
          currentJob.failedCount = info.failedCount;
          pushLog('info', `[${info.current}/${info.total}] 解析開始: ${info.title}`);
          await flushState(true);
        },
        {
          onStage: (stage) => {
            trace.stage = stage;
            void flushState(true);
          },
          onLog: (level, message) => {
            pushLog(level, message);
            void flushState(false);
          },
          onRequestStart: (info) => {
            trace.model = info.model;
            trace.endpoint = info.endpoint;
            trace.promptText = info.promptText;
            trace.thinkingText = '';
            trace.responseText = '';
            pushLog(
              'info',
              `Ollama送信 (試行${info.stageIndex}: フォルダ${info.folderCount}件, 本文${info.bodyChars}字${info.numCtx ? `, num_ctx=${info.numCtx}` : ''})`,
            );
            void flushState(true);
          },
          onRetry: (reason, nextStageIndex) => {
            pushLog('warn', `${reason} (次の試行: ${nextStageIndex})`);
            void flushState(true);
          },
          onToken: (delta) => {
            if (delta.thinkingDelta) {
              trace.thinkingText += delta.thinkingDelta;
            }
            if (delta.contentDelta) {
              trace.responseText += delta.contentDelta;
            }
            void flushState(false);
          },
        },
        signal,
      );

      trace.stage = res.failedCount > 0 && res.analyzedCount === 0 ? 'エラー' : '完了';
      pushLog(
        res.failedCount > 0 ? 'warn' : 'info',
        `全処理完了（成功: ${res.analyzedCount}件, 失敗: ${res.failedCount}件）`,
      );

      currentJob = {
        status: res.failedCount > 0 && res.analyzedCount === 0 ? 'error' : 'done',
        total: res.analyzedCount + res.failedCount,
        current: res.analyzedCount + res.failedCount,
        currentTitle: '',
        analyzedCount: res.analyzedCount,
        failedCount: res.failedCount,
        error: res.errors[0],
        updatedAt: Date.now(),
        trace,
      };
      await flushState(true);
    } catch (err) {
      const isAborted = err instanceof DOMException && err.name === 'AbortError';
      const msg = isAborted
        ? 'ユーザーにより解析を中断しました'
        : err instanceof Error
          ? err.message
          : String(err);
      trace.stage = isAborted ? '中断' : 'エラー';
      pushLog(isAborted ? 'warn' : 'error', msg);
      currentJob = {
        status: isAborted ? 'idle' : 'error',
        total: currentJob.total,
        current: currentJob.current,
        currentTitle: '',
        analyzedCount: currentJob.analyzedCount,
        failedCount: currentJob.failedCount,
        error: isAborted ? undefined : msg,
        updatedAt: Date.now(),
        trace,
      };
      await flushState(true);
    } finally {
      currentAbortController = null;
      isAnalyzingDump = false;
    }
  })();

  return true;
}

async function cancelDumpAnalysisJob(): Promise<void> {
  currentAbortController?.abort();
  currentAbortController = null;
  isAnalyzingDump = false;

  const res = await chrome.storage.local.get(ANALYSIS_JOB_KEY);
  const prev = res[ANALYSIS_JOB_KEY] as AnalysisJobState | undefined;
  const next: AnalysisJobState = {
    status: 'idle',
    total: prev?.total ?? 0,
    current: prev?.current ?? 0,
    currentTitle: '',
    analyzedCount: prev?.analyzedCount ?? 0,
    failedCount: prev?.failedCount ?? 0,
    updatedAt: Date.now(),
    trace: prev?.trace
      ? {
          ...prev.trace,
          stage: '中断',
          logs: [
            ...prev.trace.logs,
            {
              time: formatLogTime(),
              level: 'warn' as const,
              message: 'ユーザーにより解析を中断しました',
            },
          ].slice(-50),
        }
      : undefined,
  };
  await setAnalysisJobState(next);
}

async function getSyncedAnalysisJobState(): Promise<AnalysisJobState | null> {
  const res = await chrome.storage.local.get(ANALYSIS_JOB_KEY);
  const job = (res[ANALYSIS_JOB_KEY] as AnalysisJobState | undefined) ?? null;
  if (job && job.status === 'running' && !isAnalyzingDump) {
    // Service Worker 再起動等で途切れたゴースト状態を自動修復
    const repaired: AnalysisJobState = {
      ...job,
      status: 'idle',
      currentTitle: '',
      updatedAt: Date.now(),
      trace: job.trace
        ? {
            ...job.trace,
            stage: '中断済',
          }
        : undefined,
    };
    await setAnalysisJobState(repaired);
    return repaired;
  }
  return job;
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
          case 'CANCEL_ANALYZE_DUMP': {
            await cancelDumpAnalysisJob();
            sendResponse({ ok: true });
            break;
          }
          case 'GET_ANALYSIS_JOB': {
            const job = await getSyncedAnalysisJobState();
            sendResponse({ ok: true, data: job });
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
