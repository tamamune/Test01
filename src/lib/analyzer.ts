import type { AppSettings, BookmarkMeta, FolderNode } from '../types';
import {
  ensureFolderPath,
  getBookmarksInFolder,
  getDumpFolderId,
  getFolderHierarchy,
  getQuarantineFolderId,
} from './bookmarks';
import { getAllBookmarkMetas, getBookmarkMeta, putBookmarkMeta } from './db';
import { fetchPageWithStatus } from './fetcher';
import { extractContentViaOffscreen } from './offscreenClient';
import { analyzeBookmarkWithOllama, type OllamaStreamCallbacks } from './ollama';
import { getSettings } from './settings';
import { findSimilarBookmarks } from './similarity';
import { createSnapshot } from './snapshots';
import { normalizeUrl } from './url';

export interface AnalysisTraceCallbacks extends OllamaStreamCallbacks {
  onStage?: (stage: string) => void;
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void;
}

/**
 * 単一ブックマークを解析し、IndexedDB に提案結果を保存する
 */
export async function analyzeSingleBookmark(
  node: chrome.bookmarks.BookmarkTreeNode,
  settings: AppSettings,
  folders: FolderNode[],
  existingMetas: BookmarkMeta[],
  trace?: AnalysisTraceCallbacks,
  signal?: AbortSignal,
): Promise<BookmarkMeta> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const url = node.url ?? '';
  const normalizedUrl = normalizeUrl(url);
  const existingMeta = await getBookmarkMeta(node.id);
  const existingTags = existingMeta?.tags ?? [];

  // 1. 死活・リダイレクトチェック & HTML取得
  trace?.onStage?.('ページ取得中');
  trace?.onLog?.('info', `ページ取得開始: ${url}`);
  const fetchResult = await fetchPageWithStatus(url);
  trace?.onLog?.(
    fetchResult.status === 'dead_link' ? 'warn' : 'info',
    `ページ取得結果: ${fetchResult.status} (HTTP ${fetchResult.httpStatus ?? 'N/A'})`,
  );

  // 2. HTMLが取得できた場合は Offscreen Document で本文抽出
  let extractedTitle = node.title;
  let description = '';
  let textContent = '';
  let manualReview = false;

  if (fetchResult.html) {
    trace?.onStage?.('本文抽出中');
    const extracted = await extractContentViaOffscreen(
      fetchResult.html,
      fetchResult.redirectUrl || url,
      settings.maxContentChars,
    );
    extractedTitle = extracted.title || node.title;
    description = extracted.description;
    textContent = extracted.textContent;
    manualReview = extracted.extractionFailed;
    trace?.onLog?.(
      manualReview ? 'warn' : 'info',
      `本文抽出完了: ${textContent.length}文字${manualReview ? '（短いためタイトル推論）' : ''}`,
    );
  } else {
    manualReview = true;
    trace?.onLog?.('warn', 'HTML未取得のためタイトル・URLのみで推論します');
  }

  // 3. Ollama による一括推論
  trace?.onStage?.('Ollama推論中');
  const aiResult = await analyzeBookmarkWithOllama({
    endpoint: settings.ollamaEndpoint,
    model: settings.ollamaModel,
    url: fetchResult.redirectUrl || url,
    originalTitle: node.title,
    extractedTitle,
    description,
    textContent,
    folders,
    callbacks: trace,
    signal,
  });
  trace?.onLog?.('info', `Ollama推論完了: 確信度 ${Math.round(aiResult.confidence * 100)}%`);

  // タブ退避時のセッションタグ等があれば保持しつつマージ
  const sessionTags = existingTags.filter((t) => t.startsWith('tab-archive-'));
  const mergedTags = Array.from(new Set([...aiResult.tags, ...sessionTags]));

  // 4. 重複・類似ブックマーク検知
  const { duplicateIds, similarIds } = findSimilarBookmarks(
    {
      bookmarkId: node.id,
      normalizedUrl,
      url,
      tags: mergedTags,
    },
    existingMetas,
  );

  const status =
    fetchResult.status === 'dead_link'
      ? 'dead_link'
      : fetchResult.status === 'moved'
        ? 'moved'
        : 'pending_dump';

  const meta: BookmarkMeta = {
    bookmarkId: node.id,
    url,
    normalizedUrl,
    originalTitle: node.title,
    cleanedTitle: aiResult.cleanedTitle,
    summary: aiResult.summary,
    tags: mergedTags,
    status,
    httpStatus: fetchResult.httpStatus,
    redirectUrl: fetchResult.redirectUrl,
    addedAt: node.dateAdded ?? existingMeta?.addedAt ?? Date.now(),
    lastCheckedAt: Date.now(),
    aiProposal: {
      targetFolderId: aiResult.targetFolderId,
      suggestedNewFolderPath: aiResult.suggestedNewFolderPath,
      confidence: aiResult.confidence,
      reason: aiResult.reason,
      similarBookmarkIds: similarIds,
      duplicateBookmarkIds: duplicateIds,
      manualReview,
    },
  };

  await putBookmarkMeta(meta);
  return meta;
}

/**
 * Dumpフォルダ内のブックマークを一括解析する
 */
export async function analyzeDumpFolder(
  onProgress?: (info: {
    current: number;
    total: number;
    title: string;
    analyzedCount: number;
    failedCount: number;
  }) => Promise<void> | void,
  trace?: AnalysisTraceCallbacks,
  signal?: AbortSignal,
): Promise<{
  analyzedCount: number;
  failedCount: number;
  errors: string[];
}> {
  const settings = await getSettings();
  const [dumpFolderId, quarantineFolderId] = await Promise.all([
    getDumpFolderId(settings),
    getQuarantineFolderId(settings),
  ]);

  const [dumpBookmarks, folders, existingMetas] = await Promise.all([
    getBookmarksInFolder(dumpFolderId),
    getFolderHierarchy([dumpFolderId, quarantineFolderId]),
    getAllBookmarkMetas(),
  ]);

  let analyzedCount = 0;
  let failedCount = 0;
  const errors: string[] = [];
  const total = dumpBookmarks.length;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const node = dumpBookmarks[i];
    if (onProgress) {
      await onProgress({
        current: i + 1,
        total,
        title: node.title || node.url || '',
        analyzedCount,
        failedCount,
      });
    }
    try {
      const updated = await analyzeSingleBookmark(
        node,
        settings,
        folders,
        existingMetas,
        trace,
        signal,
      );
      const idx = existingMetas.findIndex((m) => m.bookmarkId === updated.bookmarkId);
      if (idx >= 0) {
        existingMetas[idx] = updated;
      } else {
        existingMetas.push(updated);
      }
      analyzedCount++;
    } catch (err) {
      failedCount++;
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${node.title}: ${msg}`);
    }
  }

  return { analyzedCount, failedCount, errors };
}

export interface ApproveItemInput {
  bookmarkId: string;
  cleanedTitle: string;
  targetFolderId: string | null;
  suggestedNewFolderPath: string | null;
  tags: string[];
  useRedirectUrl?: boolean;
}

/**
 * 単一の承認を実行し、ブックマーク移動・タイトル更新・DB確定を行う
 */
export async function approveProposal(input: ApproveItemInput): Promise<void> {
  const meta = await getBookmarkMeta(input.bookmarkId);
  if (!meta) {
    throw new Error('対象のメタデータが見つかりません。');
  }

  let destinationFolderId = input.targetFolderId;
  if (!destinationFolderId && input.suggestedNewFolderPath) {
    destinationFolderId = await ensureFolderPath(input.suggestedNewFolderPath);
  }
  if (!destinationFolderId) {
    destinationFolderId = '1'; // ブックマークバー直下
  }

  const nextUrl =
    input.useRedirectUrl && meta.redirectUrl ? meta.redirectUrl : meta.url;

  await chrome.bookmarks.update(input.bookmarkId, {
    title: input.cleanedTitle.trim() || meta.originalTitle,
    url: nextUrl,
  });

  await chrome.bookmarks.move(input.bookmarkId, {
    parentId: destinationFolderId,
  });

  await putBookmarkMeta({
    ...meta,
    url: nextUrl,
    normalizedUrl: normalizeUrl(nextUrl),
    cleanedTitle: input.cleanedTitle.trim() || meta.originalTitle,
    tags: input.tags,
    status: 'active',
    redirectUrl: input.useRedirectUrl ? undefined : meta.redirectUrl,
  });
}

/**
 * 一括承認を実行する（直前に自動スナップショットを作成）
 */
export async function bulkApproveProposals(items: ApproveItemInput[]): Promise<number> {
  if (items.length === 0) return 0;

  await createSnapshot('pre_bulk_move', `一括承認移動前 (${items.length}件)`);

  let movedCount = 0;
  for (const item of items) {
    await approveProposal(item);
    movedCount++;
  }
  return movedCount;
}
