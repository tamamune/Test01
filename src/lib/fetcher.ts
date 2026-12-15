import { normalizeUrl } from './url';

export interface FetchPageResult {
  status: 'ok' | 'dead_link' | 'moved';
  httpStatus?: number;
  redirectUrl?: string;
  html?: string;
  errorMessage?: string;
}

/**
 * 対象URLへアクセスし、死活・リダイレクト移転・HTML本文を取得する
 */
export async function fetchPageWithStatus(
  url: string,
  timeoutMs = 12000,
): Promise<FetchPageResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });

    const httpStatus = response.status;

    if (httpStatus === 404 || httpStatus === 410 || httpStatus >= 500) {
      return {
        status: httpStatus === 404 || httpStatus === 410 ? 'dead_link' : 'ok',
        httpStatus,
      };
    }

    let status: 'ok' | 'moved' = 'ok';
    let redirectUrl: string | undefined;

    if (response.redirected && response.url) {
      const normalizedOriginal = normalizeUrl(url);
      const normalizedFinal = normalizeUrl(response.url);
      if (normalizedOriginal !== normalizedFinal) {
        status = 'moved';
        redirectUrl = response.url;
      }
    }

    const contentType = response.headers.get('content-type') || '';
    let html: string | undefined;
    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      html = await response.text();
    }

    return {
      status,
      httpStatus,
      redirectUrl,
      html,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: 'dead_link',
      errorMessage: message,
    };
  } finally {
    clearTimeout(timer);
  }
}
