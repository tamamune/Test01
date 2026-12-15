import { useEffect, useState } from 'react';
import { CheckCircle2, PlugZap, Save } from 'lucide-react';
import { sendRuntimeMessage } from '../../lib/runtimeClient';
import { DEFAULT_SETTINGS, getSettings, saveSettings } from '../../lib/settings';
import type { AppSettings } from '../../types';

interface SettingsTabProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function SettingsTab({ onNotify }: SettingsTabProps) {
  const [form, setForm] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [excludedText, setExcludedText] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    void (async () => {
      const s = await getSettings();
      setForm(s);
      setExcludedText(s.excludedDomains.join(', '));
    })();
  }, []);

  const handleTestOllama = async () => {
    setTesting(true);
    try {
      const res = await sendRuntimeMessage<{ models: string[] }>({
        type: 'TEST_OLLAMA',
        endpoint: form.ollamaEndpoint,
      });
      setModels(res.models);
      onNotify(
        'success',
        `接続成功！ ${res.models.length}個のモデルを検出しました。`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const excludedDomains = excludedText
      .split(',')
      .map((d) => d.trim())
      .filter(Boolean);
    await saveSettings({ ...form, excludedDomains });
    onNotify('success', '設定を保存しました。');
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
      <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
        <h2 className="text-xs font-semibold text-slate-800">ローカルLLM (Ollama)</h2>

        <div>
          <label className="block text-[11px] font-medium text-slate-600">
            エンドポイントURL
          </label>
          <div className="mt-1 flex gap-1.5">
            <input
              type="url"
              value={form.ollamaEndpoint}
              onChange={(e) => setForm({ ...form, ollamaEndpoint: e.target.value })}
              className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTestOllama()}
              className="flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
            >
              <PlugZap className="h-3.5 w-3.5" />
              接続テスト
            </button>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600">
            使用モデル名
          </label>
          {models.length > 0 ? (
            <select
              value={form.ollamaModel}
              onChange={(e) => setForm({ ...form, ollamaModel: e.target.value })}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={form.ollamaModel}
              onChange={(e) => setForm({ ...form, ollamaModel: e.target.value })}
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
          )}
        </div>

        <p className="rounded bg-slate-50 p-2 text-[10px] text-slate-500">
          ※ Ollama が 403 エラーを返す場合は、環境変数{' '}
          <code>OLLAMA_ORIGINS="chrome-extension://*"</code> を設定して Ollama を再起動してください。
        </p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
        <h2 className="text-xs font-semibold text-slate-800">フォルダ・動作設定</h2>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-600">
              Dumpフォルダ名
            </label>
            <input
              type="text"
              value={form.dumpFolderName}
              onChange={(e) => setForm({ ...form, dumpFolderName: e.target.value })}
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600">
              隔離フォルダ名
            </label>
            <input
              type="text"
              value={form.quarantineFolderName}
              onChange={(e) =>
                setForm({ ...form, quarantineFolderName: e.target.value })
              }
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-600">
              積読判定日数 (日)
            </label>
            <input
              type="number"
              min={1}
              value={form.tsundokuDays}
              onChange={(e) =>
                setForm({ ...form, tsundokuDays: Number(e.target.value) || 30 })
              }
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600">
              死活チェック件数/回
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={form.healthCheckBatchSize}
              onChange={(e) =>
                setForm({
                  ...form,
                  healthCheckBatchSize: Number(e.target.value) || 20,
                })
              }
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={form.autoQueueOnCreate}
            onChange={(e) =>
              setForm({ ...form, autoQueueOnCreate: e.target.checked })
            }
          />
          Dump追加時に自動でAI解析を実行する
        </label>

        <div>
          <label className="block text-[11px] font-medium text-slate-600">
            除外ドメイン（カンマ区切り）
          </label>
          <input
            type="text"
            placeholder="example.com, intranet.local"
            value={excludedText}
            onChange={(e) => setExcludedText(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
        </div>
      </div>

      <button
        type="submit"
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
      >
        <Save className="h-4 w-4" />
        設定を保存
      </button>

      {models.length > 0 && (
        <div className="flex items-center gap-1 text-[11px] text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Ollama 接続確認済み
        </div>
      )}
    </form>
  );
}
