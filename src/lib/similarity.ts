import type { BookmarkMeta } from '../types';
import { getDomain } from './url';

/**
 * 2つのタグ配列間の Jaccard 係数（0.0〜1.0）を計算する
 */
export function computeJaccard(tagsA: string[], tagsB: string[]): number {
  const setA = new Set(tagsA.map((t) => t.trim().toLowerCase()).filter(Boolean));
  const setB = new Set(tagsB.map((t) => t.trim().toLowerCase()).filter(Boolean));

  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }

  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface SimilarityResult {
  duplicateIds: string[];
  similarIds: string[];
}

/**
 * 既存メタデータ群と照合し、重複（normalizedUrl完全一致）および類似ブックマークIDを返す
 */
export function findSimilarBookmarks(
  candidate: {
    bookmarkId: string;
    normalizedUrl: string;
    url: string;
    tags: string[];
  },
  existingMetas: BookmarkMeta[],
): SimilarityResult {
  const duplicateIds: string[] = [];
  const similarIds: string[] = [];
  const candidateDomain = getDomain(candidate.url);

  for (const existing of existingMetas) {
    if (existing.bookmarkId === candidate.bookmarkId) continue;

    if (existing.normalizedUrl === candidate.normalizedUrl) {
      duplicateIds.push(existing.bookmarkId);
      continue;
    }

    const jaccard = computeJaccard(candidate.tags, existing.tags);
    const sameDomain = candidateDomain !== '' && candidateDomain === getDomain(existing.url);

    if (jaccard >= 0.4 || (sameDomain && jaccard >= 0.25)) {
      similarIds.push(existing.bookmarkId);
    }
  }

  return { duplicateIds, similarIds };
}
