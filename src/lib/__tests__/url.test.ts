import { describe, expect, it } from 'vitest';
import { getDomain, isExcludedUrl, normalizeUrl } from '../url';

describe('URLユーティリティ', () => {
  it('トラッキングパラメータを除去し、パラメータ順・末尾スラッシュを正規化する', () => {
    const raw =
      'https://Example.COM/articles/hello/?utm_source=x&b=2&fbclid=123&a=1#section';
    expect(normalizeUrl(raw)).toBe('https://example.com/articles/hello?a=1&b=2');
  });

  it('ルートパスのスラッシュは維持する', () => {
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('ドメインを小文字で抽出する', () => {
    expect(getDomain('https://Docs.GitHub.com/ja')).toBe('docs.github.com');
  });

  it('chrome:// や localhost や指定ドメインを除外対象と判定する', () => {
    expect(isExcludedUrl('chrome://extensions', [])).toBe(true);
    expect(isExcludedUrl('about:blank', [])).toBe(true);
    expect(isExcludedUrl('http://localhost:3000/app', [])).toBe(true);
    expect(isExcludedUrl('https://intranet.corp.local/page', ['corp.local'])).toBe(true);
    expect(isExcludedUrl('https://developer.mozilla.org/ja/', ['corp.local'])).toBe(false);
  });
});
