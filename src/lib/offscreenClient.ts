import type { ExtractedPageContent, RuntimeMessage } from '../types';

let creatingOffscreen: Promise<void> | null = null;

/**
 * Offscreen Document が存在しない場合のみ作成する（排他制御付き）
 */
async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');

  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [offscreenUrl],
  });

  if (existingContexts.length > 0) {
    return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.DOM_PARSER],
    justification: 'HTMLからDOMParserとReadabilityを用いてタイトル・説明・本文を抽出するため',
  });

  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}

/**
 * Offscreen Document 経由でHTMLから本文コンテキストを抽出する
 */
export async function extractContentViaOffscreen(
  html: string,
  url: string,
  maxChars: number,
): Promise<ExtractedPageContent> {
  await ensureOffscreenDocument();
  const message: RuntimeMessage = {
    type: 'EXTRACT_HTML',
    html,
    url,
    maxChars,
  };
  const response = (await chrome.runtime.sendMessage(message)) as
    | ExtractedPageContent
    | undefined;

  if (!response) {
    return {
      title: '',
      description: '',
      textContent: '',
      extractionFailed: true,
    };
  }
  return response;
}
