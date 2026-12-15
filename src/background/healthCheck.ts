import { getQuarantineFolderId } from '../lib/bookmarks';
import { getAllBookmarkMetas, getBookmarkMeta, putBookmarkMeta } from '../lib/db';
import { fetchPageWithStatus } from '../lib/fetcher';
import { getSettings } from '../lib/settings';
import { normalizeUrl } from '../lib/url';

/**
 * バックグラウンドで登録済みブックマークをバッチ分割（デフォルト20件）で死活・移転チェックする
 */
export async function runHealthCheckBatch(): Promise<{
  checkedCount: number;
  deadCount: number;
  movedCount: number;
}> {
  const settings = await getSettings();
  const metas = await getAllBookmarkMetas();

  // lastCheckedAt が古い順（未チェック優先）でソート
  const targets = metas
    .filter((m) => m.status === 'active' || m.status === 'moved')
    .sort((a, b) => (a.lastCheckedAt ?? 0) - (b.lastCheckedAt ?? 0))
    .slice(0, settings.healthCheckBatchSize);

  let checkedCount = 0;
  let deadCount = 0;
  let movedCount = 0;

  for (const meta of targets) {
    const result = await fetchPageWithStatus(meta.url);
    checkedCount++;

    if (result.status === 'dead_link') {
      deadCount++;
      await putBookmarkMeta({
        ...meta,
        status: 'dead_link',
        httpStatus: result.httpStatus,
        lastCheckedAt: Date.now(),
      });
    } else if (result.status === 'moved' && result.redirectUrl) {
      movedCount++;
      await putBookmarkMeta({
        ...meta,
        status: 'moved',
        httpStatus: result.httpStatus,
        redirectUrl: result.redirectUrl,
        lastCheckedAt: Date.now(),
      });
    } else {
      await putBookmarkMeta({
        ...meta,
        httpStatus: result.httpStatus,
        lastCheckedAt: Date.now(),
      });
    }
  }

  return { checkedCount, deadCount, movedCount };
}

/**
 * リンク切れブックマークを専用の隔離フォルダへ移動する
 */
export async function quarantineDeadLink(bookmarkId: string): Promise<void> {
  const settings = await getSettings();
  const quarantineId = await getQuarantineFolderId(settings);
  await chrome.bookmarks.move(bookmarkId, { parentId: quarantineId });
}

/**
 * すべてのリンク切れブックマークを一括で隔離フォルダへ移動する
 */
export async function quarantineAllDeadLinks(): Promise<number> {
  const settings = await getSettings();
  const quarantineId = await getQuarantineFolderId(settings);
  const metas = await getAllBookmarkMetas();
  const deadLinks = metas.filter((m) => m.status === 'dead_link');

  let moved = 0;
  for (const item of deadLinks) {
    try {
      await chrome.bookmarks.move(item.bookmarkId, { parentId: quarantineId });
      moved++;
    } catch {
      // 既に削除済み等の場合はスキップ
    }
  }
  return moved;
}

/**
 * 移転先URLをブックマークとDBに適用する
 */
export async function applyMovedUrl(bookmarkId: string, newUrl: string): Promise<void> {
  const meta = await getBookmarkMeta(bookmarkId);
  if (!meta) return;

  await chrome.bookmarks.update(bookmarkId, { url: newUrl });
  await putBookmarkMeta({
    ...meta,
    url: newUrl,
    normalizedUrl: normalizeUrl(newUrl),
    status: 'active',
    redirectUrl: undefined,
    lastCheckedAt: Date.now(),
  });
}
