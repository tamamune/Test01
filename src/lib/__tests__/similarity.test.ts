import { describe, expect, it } from 'vitest';
import type { BookmarkMeta } from '../../types';
import { computeJaccard, findSimilarBookmarks } from '../similarity';

function makeMeta(partial: Partial<BookmarkMeta>): BookmarkMeta {
  return {
    bookmarkId: '1',
    url: 'https://example.com/a',
    normalizedUrl: 'https://example.com/a',
    originalTitle: 'Title',
    cleanedTitle: 'Title',
    summary: [],
    tags: [],
    status: 'active',
    addedAt: 1000,
    ...partial,
  };
}

describe('類似・重複検知ユーティリティ', () => {
  it('Jaccard係数を正しく計算する', () => {
    expect(computeJaccard(['AI', 'LLM', 'React'], ['ai', 'llm', 'TypeScript'])).toBeCloseTo(
      0.5,
    );
    expect(computeJaccard([], ['AI'])).toBe(0);
  });

  it('normalizedUrl一致を重複、タグ高一致または同一ドメイン類似を類似として検知する', () => {
    const existing: BookmarkMeta[] = [
      makeMeta({
        bookmarkId: '10',
        url: 'https://example.com/post-1',
        normalizedUrl: 'https://example.com/post-1',
        tags: ['AI', 'Ollama'],
      }),
      makeMeta({
        bookmarkId: '20',
        url: 'https://other.dev/guide',
        normalizedUrl: 'https://other.dev/guide',
        tags: ['TypeScript', 'Chrome', 'AI'],
      }),
    ];

    const result = findSimilarBookmarks(
      {
        bookmarkId: '99',
        url: 'https://example.com/post-1?utm_source=test',
        normalizedUrl: 'https://example.com/post-1',
        tags: ['TypeScript', 'Chrome', 'React'],
      },
      existing,
    );

    expect(result.duplicateIds).toEqual(['10']);
    expect(result.similarIds).toEqual(['20']);
  });
});
