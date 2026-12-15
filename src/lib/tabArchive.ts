import type { AppSettings, TabArchiveResult, TabArchiveSession } from '../types';
import { getAllBookmarkNodes, getDumpFolderId } from './bookmarks';
import { getAllBookmarkMetas, putBookmarkMeta } from './db';
import { isExcludedUrl, normalizeUrl } from './url';

function formatSessionTag(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `tab-archive-${yyyy}${mm}${dd}-${hh}${min}`;
}

/**
 * 現在のウィンドウ内の退避対象タブと除外件数を取得する
 */
export async function getArchivableTabs(settings: AppSettings): Promise<{
  targetTabs: chrome.tabs.Tab[];
  excludedCount: number;
}> {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const targetTabs: chrome.tabs.Tab[] = [];
  let excludedCount = 0;

  for (const tab of tabs) {
    if (tab.pinned || isExcludedUrl(tab.url, settings.excludedDomains)) {
      excludedCount++;
      continue;
    }
    targetTabs.push(tab);
  }

  return { targetTabs, excludedCount };
}

/**
 * 現在のウィンドウのタブをDumpフォルダへ退避し、タブを閉じる
 */
export async function archiveCurrentWindowTabs(
  settings: AppSettings,
): Promise<TabArchiveResult> {
  const [{ targetTabs, excludedCount }, dumpFolderId, allNodes, allMetas] =
    await Promise.all([
      getArchivableTabs(settings),
      getDumpFolderId(settings),
      getAllBookmarkNodes(),
      getAllBookmarkMetas(),
    ]);

  const sessionTag = formatSessionTag(new Date());
  const existingUrlToNodeId = new Map<string, string>();
  for (const node of allNodes) {
    if (node.url) {
      existingUrlToNodeId.set(normalizeUrl(node.url), node.id);
    }
  }
  const metaMap = new Map(allMetas.map((m) => [m.bookmarkId, m]));

  let archivedCount = 0;
  let duplicateSkippedCount = 0;
  const tabIdsToClose: number[] = [];

  for (const tab of targetTabs) {
    if (!tab.url || tab.id === undefined) continue;
    const normalized = normalizeUrl(tab.url);
    const existingBookmarkId = existingUrlToNodeId.get(normalized);

    if (existingBookmarkId) {
      // 重複時は新規追加せず、既存メタデータにセッションタグを追記してタブのみ閉じる
      duplicateSkippedCount++;
      const existingMeta = metaMap.get(existingBookmarkId);
      if (existingMeta && !existingMeta.tags.includes(sessionTag)) {
        await putBookmarkMeta({
          ...existingMeta,
          tags: [...existingMeta.tags, sessionTag],
        });
      }
      tabIdsToClose.push(tab.id);
      continue;
    }

    const title = tab.title?.trim() || tab.url;
    const created = await chrome.bookmarks.create({
      parentId: dumpFolderId,
      title,
      url: tab.url,
    });

    existingUrlToNodeId.set(normalized, created.id);
    await putBookmarkMeta({
      bookmarkId: created.id,
      url: tab.url,
      normalizedUrl: normalized,
      originalTitle: title,
      cleanedTitle: title,
      summary: [],
      tags: [sessionTag],
      status: 'pending_dump',
      addedAt: Date.now(),
    });

    archivedCount++;
    tabIdsToClose.push(tab.id);
  }

  // ウィンドウが閉じてしまわないよう、全タブが対象の場合は新しいタブを1つ残す
  const allTabs = await chrome.tabs.query({ currentWindow: true });
  if (tabIdsToClose.length > 0 && tabIdsToClose.length >= allTabs.length) {
    await chrome.tabs.create({ active: true });
  }

  if (tabIdsToClose.length > 0) {
    await chrome.tabs.remove(tabIdsToClose);
  }

  return {
    archivedCount,
    duplicateSkippedCount,
    excludedCount,
    sessionTag,
  };
}

/**
 * 退避セッション（`tab-archive-*` タグ）の一覧を取得する
 */
export async function getTabArchiveSessions(): Promise<TabArchiveSession[]> {
  const metas = await getAllBookmarkMetas();
  const sessionMap = new Map<string, typeof metas>();

  for (const meta of metas) {
    for (const tag of meta.tags) {
      if (tag.startsWith('tab-archive-')) {
        const list = sessionMap.get(tag) ?? [];
        list.push(meta);
        sessionMap.set(tag, list);
      }
    }
  }

  const sessions: TabArchiveSession[] = [];
  for (const [sessionTag, items] of sessionMap.entries()) {
    const raw = sessionTag.replace('tab-archive-', '');
    const m = raw.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/);
    const createdAtLabel = m
      ? `${m[1]}/${m[2]}/${m[3]} ${m[4]}:${m[5]}`
      : sessionTag;
    sessions.push({ sessionTag, createdAtLabel, items });
  }

  return sessions.sort((a, b) => b.sessionTag.localeCompare(a.sessionTag));
}

/**
 * 指定セッションのブックマークを新しいタブでまとめて再展開する
 */
export async function reopenTabArchiveSession(sessionTag: string): Promise<number> {
  const metas = await getAllBookmarkMetas();
  const targets = metas.filter((m) => m.tags.includes(sessionTag));
  for (const item of targets) {
    await chrome.tabs.create({ url: item.url, active: false });
  }
  return targets.length;
}
