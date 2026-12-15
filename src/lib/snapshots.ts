import type { BookmarkMeta, BookmarkSnapshot, SnapshotReason } from '../types';
import {
  addSnapshot,
  clearAndPutAllMetas,
  getAllBookmarkMetas,
  getSnapshot,
  pruneSnapshots,
} from './db';
import { getAllBookmarkNodes } from './bookmarks';

const REASON_LABELS: Record<SnapshotReason, string> = {
  pre_bulk_move: '一括移動前の自動保存',
  daily_auto: '日次自動バックアップ',
  manual: '手動バックアップ',
  pre_restore: '復元前の自動バックアップ',
};

/**
 * 現在のブックマークツリーと IndexedDB メタデータをスナップショット保存（最大10世代）
 */
export async function createSnapshot(
  reason: SnapshotReason,
  customLabel?: string,
): Promise<BookmarkSnapshot> {
  const [tree, metaRecords, allNodes] = await Promise.all([
    chrome.bookmarks.getTree(),
    getAllBookmarkMetas(),
    getAllBookmarkNodes(),
  ]);

  const snapshot: BookmarkSnapshot = {
    id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    reason,
    label: customLabel || REASON_LABELS[reason],
    bookmarkCount: allNodes.length,
    tree,
    metaRecords,
  };

  await addSnapshot(snapshot);
  await pruneSnapshots(10);
  return snapshot;
}

/**
 * スナップショットからブックマークツリーとメタデータを復元する
 */
export async function restoreSnapshot(snapshotId: string): Promise<void> {
  const snapshot = await getSnapshot(snapshotId);
  if (!snapshot) {
    throw new Error('指定されたスナップショットが見つかりません。');
  }

  // 復元直前の状態を安全のためバックアップ
  await createSnapshot('pre_restore', '復元前の自動バックアップ');

  const currentTree = await chrome.bookmarks.getTree();
  const currentRoots = currentTree[0]?.children ?? [];
  const snapRoots = snapshot.tree[0]?.children ?? [];

  // 既存ルートフォルダ配下の子要素をすべて削除
  for (const rootFolder of currentRoots) {
    const children = await chrome.bookmarks.getChildren(rootFolder.id);
    for (const child of children) {
      await chrome.bookmarks.removeTree(child.id);
    }
  }

  // oldId -> newId のマッピングを保持しつつ再帰的にブックマークを再構築
  const idMap = new Map<string, string>();

  const recreateChildren = async (
    nodes: chrome.bookmarks.BookmarkTreeNode[],
    targetParentId: string,
  ) => {
    for (const node of nodes) {
      if (node.url) {
        const created = await chrome.bookmarks.create({
          parentId: targetParentId,
          title: node.title,
          url: node.url,
        });
        idMap.set(node.id, created.id);
      } else {
        const createdFolder = await chrome.bookmarks.create({
          parentId: targetParentId,
          title: node.title,
        });
        idMap.set(node.id, createdFolder.id);
        if (node.children && node.children.length > 0) {
          await recreateChildren(node.children, createdFolder.id);
        }
      }
    }
  };

  for (let i = 0; i < snapRoots.length; i++) {
    const snapRoot = snapRoots[i];
    const targetRoot =
      currentRoots.find((r) => r.id === snapRoot.id) ?? currentRoots[i];
    if (!targetRoot) continue;
    idMap.set(snapRoot.id, targetRoot.id);

    if (snapRoot.children && snapRoot.children.length > 0) {
      await recreateChildren(snapRoot.children, targetRoot.id);
    }
  }

  // メタデータの bookmarkId・aiProposal 内のIDを新しいIDへ張り替えて復元
  const remappedMetas: BookmarkMeta[] = [];
  for (const meta of snapshot.metaRecords) {
    const newId = idMap.get(meta.bookmarkId);
    if (!newId) continue;

    const remappedProposal = meta.aiProposal
      ? {
          ...meta.aiProposal,
          targetFolderId: meta.aiProposal.targetFolderId
            ? idMap.get(meta.aiProposal.targetFolderId) ?? null
            : null,
          similarBookmarkIds: meta.aiProposal.similarBookmarkIds
            .map((id) => idMap.get(id))
            .filter((id): id is string => Boolean(id)),
          duplicateBookmarkIds: meta.aiProposal.duplicateBookmarkIds
            ?.map((id) => idMap.get(id))
            .filter((id): id is string => Boolean(id)),
        }
      : undefined;

    remappedMetas.push({
      ...meta,
      bookmarkId: newId,
      aiProposal: remappedProposal,
    });
  }

  await clearAndPutAllMetas(remappedMetas);
}

/**
 * 外部JSON文字列からスナップショットをインポートして保存する
 */
export async function importSnapshotFromJson(jsonText: string): Promise<BookmarkSnapshot> {
  const parsed = JSON.parse(jsonText) as Partial<BookmarkSnapshot>;
  if (!Array.isArray(parsed.tree) || !Array.isArray(parsed.metaRecords)) {
    throw new Error('無効なスナップショットJSON形式です。');
  }

  const snapshot: BookmarkSnapshot = {
    id: `snap_import_${Date.now()}`,
    createdAt: Date.now(),
    reason: 'manual',
    label: parsed.label ? `インポート: ${parsed.label}` : 'インポートされたスナップショット',
    bookmarkCount: typeof parsed.bookmarkCount === 'number' ? parsed.bookmarkCount : 0,
    tree: parsed.tree,
    metaRecords: parsed.metaRecords,
  };

  await addSnapshot(snapshot);
  await pruneSnapshots(10);
  return snapshot;
}
