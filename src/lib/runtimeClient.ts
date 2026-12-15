import type { RuntimeMessage } from '../types';

export interface RuntimeResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

/**
 * Background Service Worker へメッセージを送信し、エラー時は例外を投げる
 */
export async function sendRuntimeMessage<T = unknown>(
  message: RuntimeMessage,
): Promise<T> {
  const response = (await chrome.runtime.sendMessage(message)) as
    | RuntimeResponse<T>
    | undefined;

  if (!response) {
    throw new Error('バックグラウンドからの応答がありませんでした。');
  }
  if (!response.ok) {
    throw new Error(response.error || '不明なエラーが発生しました。');
  }
  return response.data as T;
}
