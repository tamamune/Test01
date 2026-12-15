import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BookmarkMeta, BookmarkSnapshot, BookmarkStatus } from '../types';

const DB_NAME = 'SmartBookmarkDB';
const DB_VERSION = 1;

interface SmartBookmarkSchema extends DBSchema {
  bookmarks_meta: {
    key: string;
    value: BookmarkMeta;
    indexes: {
      normalizedUrl: string;
      status: BookmarkStatus;
      addedAt: number;
      tags: string;
    };
  };
  snapshots: {
    key: string;
    value: BookmarkSnapshot;
    indexes: {
      createdAt: number;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<SmartBookmarkSchema>> | null = null;

/**
 * IndexedDB (`SmartBookmarkDB` v1) を開く
 */
export function getDb(): Promise<IDBPDatabase<SmartBookmarkSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<SmartBookmarkSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('bookmarks_meta')) {
          const metaStore = db.createObjectStore('bookmarks_meta', {
            keyPath: 'bookmarkId',
          });
          metaStore.createIndex('normalizedUrl', 'normalizedUrl', { unique: false });
          metaStore.createIndex('status', 'status', { unique: false });
          metaStore.createIndex('addedAt', 'addedAt', { unique: false });
          metaStore.createIndex('tags', 'tags', { unique: false, multiEntry: true });
        }

        if (!db.objectStoreNames.contains('snapshots')) {
          const snapStore = db.createObjectStore('snapshots', {
            keyPath: 'id',
          });
          snapStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      },
    });
  }
  return dbPromise;
}

export async function getBookmarkMeta(bookmarkId: string): Promise<BookmarkMeta | undefined> {
  const db = await getDb();
  return db.get('bookmarks_meta', bookmarkId);
}

export async function putBookmarkMeta(meta: BookmarkMeta): Promise<void> {
  const db = await getDb();
  await db.put('bookmarks_meta', meta);
}

export async function deleteBookmarkMeta(bookmarkId: string): Promise<void> {
  const db = await getDb();
  await db.delete('bookmarks_meta', bookmarkId);
}

export async function getAllBookmarkMetas(): Promise<BookmarkMeta[]> {
  const db = await getDb();
  return db.getAll('bookmarks_meta');
}

export async function getMetasByNormalizedUrl(normalizedUrl: string): Promise<BookmarkMeta[]> {
  const db = await getDb();
  return db.getAllFromIndex('bookmarks_meta', 'normalizedUrl', normalizedUrl);
}

export async function getMetasByStatus(status: BookmarkStatus): Promise<BookmarkMeta[]> {
  const db = await getDb();
  return db.getAllFromIndex('bookmarks_meta', 'status', status);
}

export async function getMetasByTag(tag: string): Promise<BookmarkMeta[]> {
  const db = await getDb();
  return db.getAllFromIndex('bookmarks_meta', 'tags', tag);
}

/**
 * スナップショット復元時に `bookmarks_meta` を全入れ替えする
 */
export async function clearAndPutAllMetas(records: BookmarkMeta[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('bookmarks_meta', 'readwrite');
  await tx.store.clear();
  for (const record of records) {
    await tx.store.put(record);
  }
  await tx.done;
}

export async function addSnapshot(snapshot: BookmarkSnapshot): Promise<void> {
  const db = await getDb();
  await db.put('snapshots', snapshot);
}

export async function getAllSnapshots(): Promise<BookmarkSnapshot[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('snapshots', 'createdAt');
  // 新しい順（降順）で返す
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getSnapshot(id: string): Promise<BookmarkSnapshot | undefined> {
  const db = await getDb();
  return db.get('snapshots', id);
}

export async function deleteSnapshot(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('snapshots', id);
}

/**
 * 最大世代数を超えた古いスナップショットを削除する
 */
export async function pruneSnapshots(maxGenerations = 10): Promise<void> {
  const snapshots = await getAllSnapshots();
  if (snapshots.length <= maxGenerations) return;

  const db = await getDb();
  const tx = db.transaction('snapshots', 'readwrite');
  const toDelete = snapshots.slice(maxGenerations);
  for (const snap of toDelete) {
    await tx.store.delete(snap.id);
  }
  await tx.done;
}
