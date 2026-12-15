import { Readability } from '@mozilla/readability';
import type { ExtractedPageContent, RuntimeMessage } from '../types';

/**
 * HTML文字列を DOMParser + @mozilla/readability で解析して本文とメタ情報を抽出する
 */
function extractFromHtml(html: string, url: string, maxChars: number): ExtractedPageContent {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    // 相対パス解決のため base タグを補完
    if (!doc.querySelector('base')) {
      const base = doc.createElement('base');
      base.href = url;
      doc.head?.appendChild(base);
    }

    const title =
      doc.querySelector('title')?.textContent?.trim() ||
      doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
      '';

    const description =
      doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
      doc.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() ||
      '';

    const reader = new Readability(doc);
    const article = reader.parse();
    const rawText = (article?.textContent || doc.body?.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();

    const textContent = rawText.slice(0, maxChars);
    const extractionFailed = textContent.length < 80;

    return {
      title: article?.title?.trim() || title,
      description,
      textContent,
      extractionFailed,
    };
  } catch {
    return {
      title: '',
      description: '',
      textContent: '',
      extractionFailed: true,
    };
  }
}

chrome.runtime.onMessage.addListener(
  (message: RuntimeMessage, _sender, sendResponse) => {
    if (message.type === 'EXTRACT_HTML') {
      const result = extractFromHtml(message.html, message.url, message.maxChars);
      sendResponse(result);
    }
    return false;
  },
);
