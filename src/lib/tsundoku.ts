import type { AppSettings, TsundokuItem } from '../types';
import { getAllBookmarkNodes } from './bookmarks';
import { deleteBookmarkMeta, getAllBookmarkMetas, getBookmarkMeta, putBookmarkMeta } from './db';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * 追加から一定期間経過し、かつ追加後の閲覧履歴がない「積読」アイテムをランダムに3〜5件抽出する
 */
export async function getTsundokuItems(
  settings: AppSettings,
  limit = 5,
): Promise<TsundokuItem[]> {
  const [nodes, metas] = await Promise.all([
    getAllBookmarkNodes(),
    getAllBookmarkMetas(),
  ]);

  const metaMap = new Map(metas.map((m) => [m.bookmarkId, m]));
  const now = Date.now();
  const thresholdMs = settings.tsundokuDays * MS_PER_DAY;
  const candidates: TsundokuItem[] = [];

  for (const node of nodes) {
    if (!node.url) continue;
    const meta = metaMap.get(node.id);
    if (meta && (meta.status === 'dead_link' || meta.status === 'pending_dump')) {
      continue;
    }
    if (meta?.snoozedUntil && meta.snoozedUntil > now) {
      continue;
    }

    const addedAt = meta?.addedAt ?? node.dateAdded ?? now;
    if (now - addedAt < thresholdMs) {
      continue;
    }

    // 閲覧履歴を確認し、追加日時以降の訪問があれば積読対象外
    const visits = await chrome.history.getVisits({ url: node.url }).catch(() => []);
    const visitedAfterAdd = visits.some(
      (v) => typeof v.visitTime === 'number' && v.visitTime > addedAt,
    );
    if (visitedAfterAdd) {
      continue;
    }

    candidates.push({
      bookmarkId: node.id,
      title: meta?.cleanedTitle || node.title,
      url: node.url,
      addedAt,
      daysElapsed: Math.floor((now - addedAt) / MS_PER_DAY),
      summary: meta?.summary ?? [],
      tags: meta?.tags ?? [],
    });
  }

  // Fisher-Yates シャッフルでランダムに3〜5件ピックアップ
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  return candidates.slice(0, limit);
}

/**
 * 積読アイテムを新しいタブで開き、最終アクセス日時を更新する
 */
export async function openTsundokuItem(bookmarkId: string, url: string): Promise<void> {
  await chrome.tabs.create({ url });
  const meta = await getBookmarkMeta(bookmarkId);
  if (meta) {
    await putBookmarkMeta({
      ...meta,
      lastAccessedAt: Date.now(),
    });
  }
}

/**
 * 積読リマインダーを指定日数スヌーズする
 */
export async function snoozeTsundokuItem(bookmarkId: string, days = 7): Promise<void> {
  const meta = await getBookmarkMeta(bookmarkId);
  if (meta) {
    await putBookmarkMeta({
      ...meta,
      snoozedUntil: Date.now() + days * MS_PER_DAY,
    });
  }
}

/**
 * ブックマーク本体とメタデータの両方を削除する
 */
export async function deleteBookmarkAndMeta(bookmarkId: string): Promise<void> {
  await chrome.bookmarks.remove(bookmarkId).catch(() => undefined);
  await deleteBookmarkMeta(bookmarkId);
}
