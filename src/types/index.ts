/**
 * ブックマークメタデータのステータス
 */
export type BookmarkStatus = 'pending_dump' | 'active' | 'dead_link' | 'moved';

/**
 * AIによる分類・要約提案
 */
export interface AiProposal {
  targetFolderId: string | null;
  suggestedNewFolderPath: string | null;
  confidence: number;
  reason: string;
  similarBookmarkIds: string[];
  /** 重複（normalizedUrl完全一致）の既存ブックマークID一覧 */
  duplicateBookmarkIds?: string[];
  /** 本文抽出ができず手動確認を推奨する場合に true */
  manualReview?: boolean;
}

/**
 * IndexedDB `bookmarks_meta` ストアのレコード型（仕様書第4節準拠）
 */
export interface BookmarkMeta {
  bookmarkId: string;
  url: string;
  normalizedUrl: string;
  originalTitle: string;
  cleanedTitle: string;
  summary: string[];
  tags: string[];
  status: BookmarkStatus;
  httpStatus?: number;
  redirectUrl?: string;
  addedAt: number;
  lastCheckedAt?: number;
  lastAccessedAt?: number;
  snoozedUntil?: number;
  aiProposal?: AiProposal;
}

/**
 * スナップショット生成理由
 */
export type SnapshotReason = 'pre_bulk_move' | 'daily_auto' | 'manual' | 'pre_restore';

/**
 * IndexedDB `snapshots` ストアのレコード型
 */
export interface BookmarkSnapshot {
  id: string;
  createdAt: number;
  reason: SnapshotReason;
  label: string;
  bookmarkCount: number;
  tree: chrome.bookmarks.BookmarkTreeNode[];
  metaRecords: BookmarkMeta[];
}

/**
 * `chrome.storage.local` に保存するユーザー設定
 */
export interface AppSettings {
  ollamaEndpoint: string;
  ollamaModel: string;
  dumpFolderName: string;
  quarantineFolderName: string;
  autoQueueOnCreate: boolean;
  tsundokuDays: number;
  healthCheckBatchSize: number;
  healthCheckIntervalHours: number;
  excludedDomains: string[];
  maxContentChars: number;
}

/**
 * 既存ブックマークフォルダの階層ノード
 */
export interface FolderNode {
  id: string;
  title: string;
  path: string;
}

/**
 * Offscreen Document から返却されるページ抽出結果
 */
export interface ExtractedPageContent {
  title: string;
  description: string;
  textContent: string;
  extractionFailed: boolean;
}

/**
 * Ollama Structured Outputs のレスポンス型
 */
export interface OllamaAnalysisResult {
  targetFolderId: string | null;
  suggestedNewFolderPath: string | null;
  cleanedTitle: string;
  summary: string[];
  tags: string[];
  confidence: number;
  reason: string;
}

/**
 * 積読リマインダー表示用アイテム
 */
export interface TsundokuItem {
  bookmarkId: string;
  title: string;
  url: string;
  addedAt: number;
  daysElapsed: number;
  summary: string[];
  tags: string[];
}

/**
 * タブ退避セッション情報
 */
export interface TabArchiveSession {
  sessionTag: string;
  createdAtLabel: string;
  items: BookmarkMeta[];
}

/**
 * タブ退避結果
 */
export interface TabArchiveResult {
  archivedCount: number;
  duplicateSkippedCount: number;
  excludedCount: number;
  sessionTag: string;
}

/**
 * LLM通信モニターのログエントリ
 */
export interface LlmLogEntry {
  time: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

/**
 * LLMとのリアルタイムやり取り状態
 */
export interface LlmLiveTrace {
  model: string;
  endpoint: string;
  stage: string;
  promptText: string;
  thinkingText: string;
  responseText: string;
  logs: LlmLogEntry[];
}

/**
 * Dump解析バックグラウンドジョブの状態
 */
export interface AnalysisJobState {
  status: 'idle' | 'running' | 'done' | 'error';
  total: number;
  current: number;
  currentTitle: string;
  analyzedCount: number;
  failedCount: number;
  error?: string;
  updatedAt: number;
  trace?: LlmLiveTrace;
}

/**
 * Background / Offscreen / UI 間のランタイムメッセージ型
 */
export type RuntimeMessage =
  | { type: 'EXTRACT_HTML'; html: string; url: string; maxChars: number }
  | { type: 'ANALYZE_DUMP' }
  | { type: 'CANCEL_ANALYZE_DUMP' }
  | { type: 'GET_ANALYSIS_JOB' }
  | { type: 'ANALYZE_SINGLE'; bookmarkId: string }
  | {
      type: 'APPROVE_PROPOSAL';
      bookmarkId: string;
      cleanedTitle: string;
      targetFolderId: string | null;
      suggestedNewFolderPath: string | null;
      tags: string[];
      useRedirectUrl?: boolean;
    }
  | {
      type: 'BULK_APPROVE_PROPOSALS';
      items: Array<{
        bookmarkId: string;
        cleanedTitle: string;
        targetFolderId: string | null;
        suggestedNewFolderPath: string | null;
        tags: string[];
        useRedirectUrl?: boolean;
      }>;
    }
  | { type: 'TEST_OLLAMA'; endpoint: string }
  | { type: 'RUN_HEALTH_CHECK' }
  | { type: 'QUARANTINE_DEAD_LINK'; bookmarkId: string }
  | { type: 'QUARANTINE_ALL_DEAD_LINKS' }
  | { type: 'APPLY_MOVED_URL'; bookmarkId: string; newUrl: string }
  | { type: 'CREATE_SNAPSHOT'; reason: SnapshotReason; label?: string }
  | { type: 'RESTORE_SNAPSHOT'; snapshotId: string }
  | { type: 'ARCHIVE_TABS' }
  | { type: 'GET_STATUS_SUMMARY' };
