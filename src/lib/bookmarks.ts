import type { AppSettings, FolderNode } from '../types';

/**
 * 指定タイトルのフォルダを検索し、存在しなければ作成してIDを返す
 */
export async function findOrCreateFolder(
  title: string,
  parentId?: string,
): Promise<string> {
  const results = await chrome.bookmarks.search({ title });
  const existing = results.find(
    (node) => !node.url && node.title === title && (!parentId || node.parentId === parentId),
  );
  if (existing) {
    return existing.id;
  }

  const created = await chrome.bookmarks.create({
    title,
    ...(parentId ? { parentId } : {}),
  });
  return created.id;
}

/**
 * DumpフォルダのIDを取得（存在しない場合は自動作成）
 */
export async function getDumpFolderId(settings: AppSettings): Promise<string> {
  return findOrCreateFolder(settings.dumpFolderName || 'Dump');
}

/**
 * リンク切れ隔離フォルダのIDを取得（存在しない場合は自動作成）
 */
export async function getQuarantineFolderId(settings: AppSettings): Promise<string> {
  return findOrCreateFolder(settings.quarantineFolderName || 'リンク切れ隔離');
}

/**
 * 指定フォルダ配下の全ブックマーク（URLを持つノード）を再帰的に取得する
 */
export async function getBookmarksInFolder(
  folderId: string,
): Promise<chrome.bookmarks.BookmarkTreeNode[]> {
  const subTree = await chrome.bookmarks.getSubTree(folderId);
  const collected: chrome.bookmarks.BookmarkTreeNode[] = [];

  const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[]) => {
    for (const node of nodes) {
      if (node.url) {
        collected.push(node);
      } else if (node.children) {
        walk(node.children);
      }
    }
  };

  walk(subTree);
  return collected;
}

/**
 * ブックマークツリー全体から全ブックマークノードを取得する
 */
export async function getAllBookmarkNodes(): Promise<chrome.bookmarks.BookmarkTreeNode[]> {
  const tree = await chrome.bookmarks.getTree();
  const collected: chrome.bookmarks.BookmarkTreeNode[] = [];

  const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[]) => {
    for (const node of nodes) {
      if (node.url) {
        collected.push(node);
      } else if (node.children) {
        walk(node.children);
      }
    }
  };

  walk(tree);
  return collected;
}

/**
 * 既存ブックマークフォルダの階層リスト `[{ id, title, path }]` を構築する
 */
export async function getFolderHierarchy(
  excludeFolderIds: string[] = [],
): Promise<FolderNode[]> {
  const tree = await chrome.bookmarks.getTree();
  const excludeSet = new Set(excludeFolderIds);
  const folders: FolderNode[] = [];

  const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[], parentPath: string) => {
    for (const node of nodes) {
      if (node.url) continue;
      if (excludeSet.has(node.id)) continue;

      // ルートノード("0")や空タイトルはパスに含めない
      const currentPath =
        node.id === '0' || !node.title
          ? parentPath
          : parentPath
            ? `${parentPath}/${node.title}`
            : node.title;

      if (node.id !== '0' && node.title) {
        folders.push({
          id: node.id,
          title: node.title,
          path: currentPath,
        });
      }

      if (node.children) {
        walk(node.children, currentPath);
      }
    }
  };

  walk(tree, '');
  return folders;
}

/**
 * "開発/AI/ローカルLLM" のようなパス文字列からフォルダを辿り、不足分を作成して末端フォルダIDを返す
 */
export async function ensureFolderPath(
  pathStr: string,
  defaultRootId = '1',
): Promise<string> {
  const segments = pathStr
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return defaultRootId;
  }

  const tree = await chrome.bookmarks.getTree();
  const rootChildren = tree[0]?.children ?? [];

  // 先頭セグメントが「ブックマーク バー」等のルート直下フォルダ名と一致する場合はそこから開始
  let currentParentId = defaultRootId;
  let startIndex = 0;

  const matchedRoot = rootChildren.find(
    (child) => !child.url && child.title === segments[0],
  );
  if (matchedRoot) {
    currentParentId = matchedRoot.id;
    startIndex = 1;
  }

  for (let i = startIndex; i < segments.length; i++) {
    const segment = segments[i];
    const children = await chrome.bookmarks.getChildren(currentParentId);
    const existing = children.find((c) => !c.url && c.title === segment);
    if (existing) {
      currentParentId = existing.id;
    } else {
      const created = await chrome.bookmarks.create({
        parentId: currentParentId,
        title: segment,
      });
      currentParentId = created.id;
    }
  }

  return currentParentId;
}
