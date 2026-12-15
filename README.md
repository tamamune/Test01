# AI Smart Bookmark & Tab Manager

Chromeのブックマーク内にある一時保管用フォルダ（`Dump`）を起点に、ローカルLLM（Ollama）を用いてページ内容の解析・タイトル整形・3行要約・タグ付け・既存フォルダへの自動振り分け提案を行う Chrome 拡張機能（Manifest V3）です。

## 主な機能
- **Dumpフォルダ解析 ＆ 自動振り分け提案**: `Dump` フォルダ内のブックマークを巡回し、`@mozilla/readability` で本文抽出後、Ollama (`/api/chat` Structured Outputs) で1リクエスト完結の解析を実施。サイドパネルで内容を確認・微調整して「承認して移動」または「一括承認」できます。
- **重複・類似ブックマーク警告**: URL正規化（`utm_*` 等のトラッキングパラメータ除去）による完全一致重複と、タグ Jaccard 係数・ドメイン一致による類似記事を警告します。
- **リンク切れ（404）＆ サイト移転検知**: `chrome.alarms` により24時間ごとに20件ずつ死活監視し、リンク切れ隔離フォルダへの移動や移転先URLへの更新を提案します。
- **積読リマインダー**: 追加から指定日数（デフォルト30日）経過しても閲覧履歴がないブックマークをホーム画面にランダムでピックアップ表示します。
- **世代バックアップ（最大10世代）＆ Undo**: 一括移動直前・日次・手動でツリーとメタデータを保存し、ワンクリックで復元およびJSONエクスポート／インポートが可能です。
- **タブのDump退避**: 現在のウィンドウのタブ（ピン留め・`chrome://` 等を除外）を一括で `Dump` へ退避し、セッションタグ付きで再展開できます。

## 開発・ビルド手順
```bash
npm install
npm run typecheck
npm test
npm run build
```

## Chrome への読み込み手順
1. `npm run build` を実行して `dist/` フォルダを生成します。
2. Chrome で `chrome://extensions/` を開き、右上の「デベロッパーモード」をオンにします。
3. 「パッケージ化されていない拡張機能を読み込む」から `dist/` フォルダを選択します。

## Ollama のセットアップ
拡張機能から `http://localhost:11434` へアクセスするため、環境変数 `OLLAMA_ORIGINS` に `chrome-extension://*` を許可して Ollama を起動してください（Windows PowerShell の例）:
```powershell
$env:OLLAMA_ORIGINS="chrome-extension://*"
ollama serve
```
