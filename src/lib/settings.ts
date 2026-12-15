import type { AppSettings } from '../types';

const SETTINGS_KEY = 'ai_smart_bookmark_settings';

/**
 * デフォルト設定
 */
export const DEFAULT_SETTINGS: AppSettings = {
  ollamaEndpoint: 'http://localhost:11434',
  ollamaModel: 'llama3.2',
  dumpFolderName: 'Dump',
  quarantineFolderName: 'リンク切れ隔離',
  autoQueueOnCreate: true,
  tsundokuDays: 30,
  healthCheckBatchSize: 20,
  healthCheckIntervalHours: 24,
  excludedDomains: [],
  maxContentChars: 1500,
};

/**
 * `chrome.storage.local` から設定を読み込む
 */
export async function getSettings(): Promise<AppSettings> {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const saved = result[SETTINGS_KEY] as Partial<AppSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(saved ?? {}),
    excludedDomains: Array.isArray(saved?.excludedDomains)
      ? saved.excludedDomains
      : DEFAULT_SETTINGS.excludedDomains,
  };
}

/**
 * `chrome.storage.local` に設定を保存する
 */
export async function saveSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings();
  const next: AppSettings = {
    ...current,
    ...partial,
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}
