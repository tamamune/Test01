/**
 * URL正規化・ドメイン抽出・除外判定ユーティリティ
 */

const TRACKING_PARAM_PREFIXES = ['utm_'];

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'yclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'ref_url',
  'si',
  'igshid',
  '_hsenc',
  '_hsmi',
  'spm',
]);

/**
 * トラッキングパラメータを除去し、パラメータ順・末尾スラッシュを正規化したURLを返す
 */
export function normalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hostname = parsed.hostname.toLowerCase();
    parsed.hash = '';

    const keptParams: Array<[string, string]> = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      const lowerKey = key.toLowerCase();
      const isPrefixMatch = TRACKING_PARAM_PREFIXES.some((prefix) =>
        lowerKey.startsWith(prefix),
      );
      if (isPrefixMatch || TRACKING_PARAMS.has(lowerKey)) {
        continue;
      }
      keptParams.push([key, value]);
    }

    keptParams.sort((a, b) => a[0].localeCompare(b[0]));
    parsed.search = '';
    for (const [key, value] of keptParams) {
      parsed.searchParams.append(key, value);
    }

    // ルートパス以外の末尾スラッシュを除去して表記ゆれを防ぐ
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }

    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

/**
 * URLからホスト名（小文字）を取得する
 */
export function getDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * タブ退避や解析から除外すべきURLかどうかを判定する
 */
export function isExcludedUrl(rawUrl: string | undefined, excludedDomains: string[] = []): boolean {
  if (!rawUrl) return true;
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;

  const excludedSchemes = [
    'chrome://',
    'edge://',
    'about:',
    'chrome-extension://',
    'devtools://',
    'file://',
    'javascript:',
    'data:',
  ];
  const lower = trimmed.toLowerCase();
  if (excludedSchemes.some((scheme) => lower.startsWith(scheme))) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return true;
    }
    return excludedDomains.some((domain) => {
      const d = domain.trim().toLowerCase();
      if (!d) return false;
      return host === d || host.endsWith(`.${d}`);
    });
  } catch {
    return true;
  }
}
