import type { FolderNode, OllamaAnalysisResult } from '../types';

const ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    targetFolderId: {
      type: ['string', 'null'],
      description: '既存の最適フォルダID。該当なしの場合はnull',
    },
    suggestedNewFolderPath: {
      type: ['string', 'null'],
      description: '新規フォルダ作成を提案する場合のパス（例: 開発/AI）。既存に合う場合はnull',
    },
    cleanedTitle: {
      type: 'string',
      description: 'サイト名や不要な装飾を削ぎ落とした簡潔なタイトル',
    },
    summary: {
      type: 'array',
      items: { type: 'string' },
      minItems: 3,
      maxItems: 3,
      description: '内容を要約した3つの箇条書き配列（各40〜60文字程度）',
    },
    tags: {
      type: 'array',
      items: { type: 'string' },
      minItems: 3,
      maxItems: 5,
      description: '関連キーワードタグ（3〜5個）',
    },
    confidence: {
      type: 'number',
      description: '分類の確信度（0.0〜1.0）',
    },
    reason: {
      type: 'string',
      description: 'そのフォルダを選んだ簡潔な理由（1文）',
    },
  },
  required: [
    'targetFolderId',
    'suggestedNewFolderPath',
    'cleanedTitle',
    'summary',
    'tags',
    'confidence',
    'reason',
  ],
};

/**
 * クエリ文字列との関連度でフォルダを優先順位付けし、最大件数・最大文字数以内に絞り込む
 */
export function selectRelevantFolders(
  folders: FolderNode[],
  queryText: string,
  maxCount: number,
  maxChars: number,
): FolderNode[] {
  const tokens = queryText
    .toLowerCase()
    .split(/[\s/._\-?&=#:()[\]「」『』、。]+/)
    .filter((t) => t.length >= 2);

  const scored = folders.map((folder, index) => {
    const pathLower = folder.path.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (pathLower.includes(token)) {
        score += 1;
      }
    }
    return { folder, score, index };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  const selected: FolderNode[] = [];
  let totalChars = 0;

  for (const item of scored) {
    if (selected.length >= maxCount) break;
    const lineLen = `${item.folder.id}: ${item.folder.path}\n`.length;
    if (totalChars + lineLen > maxChars && selected.length > 0) break;
    selected.push(item.folder);
    totalChars += lineLen;
  }

  return selected;
}

/**
 * Ollama サーバーから利用可能なモデル一覧を取得する
 */
export async function listOllamaModels(endpoint: string): Promise<string[]> {
  const baseUrl = endpoint.replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/api/tags`, {
    method: 'GET',
  });

  if (!response.ok) {
    throw new Error(`Ollama接続エラー (HTTP ${response.status})`);
  }

  const data = (await response.json()) as {
    models?: Array<{ name?: string }>;
  };

  return (data.models ?? [])
    .map((m) => m.name)
    .filter((name): name is string => Boolean(name));
}

interface RetryStage {
  numCtx?: number;
  maxBodyChars: number;
  maxFolders: number;
  maxFolderChars: number;
}

const RETRY_STAGES: RetryStage[] = [
  { numCtx: 8192, maxBodyChars: 1200, maxFolders: 80, maxFolderChars: 2000 },
  { maxBodyChars: 400, maxFolders: 40, maxFolderChars: 1000 },
  { maxBodyChars: 0, maxFolders: 20, maxFolderChars: 500 },
];

export interface OllamaStreamCallbacks {
  onRequestStart?: (info: {
    model: string;
    endpoint: string;
    promptText: string;
    stageIndex: number;
    folderCount: number;
    bodyChars: number;
    numCtx?: number;
  }) => void;
  onRetry?: (reason: string, nextStageIndex: number) => void;
  onToken?: (delta: { contentDelta?: string; thinkingDelta?: string }) => void;
}

/**
 * NDJSON ストリームから Ollama のチャット応答テキストを逐次読み取る
 */
async function readOllamaChatStream(
  response: Response,
  onToken?: OllamaStreamCallbacks['onToken'],
  signal?: AbortSignal,
): Promise<string> {
  if (!response.body) {
    const data = (await response.json()) as {
      message?: { content?: string; thinking?: string };
    };
    if (data.message?.thinking) {
      onToken?.({ thinkingDelta: data.message.thinking });
    }
    if (data.message?.content) {
      onToken?.({ contentDelta: data.message.content });
    }
    return data.message?.content ?? '';
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullContent = '';

  while (true) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new DOMException('Aborted', 'AbortError');
    }
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const chunk = JSON.parse(trimmed) as {
          message?: { content?: string; thinking?: string };
        };
        const contentDelta = chunk.message?.content;
        const thinkingDelta = chunk.message?.thinking;
        if (contentDelta) {
          fullContent += contentDelta;
        }
        if (contentDelta || thinkingDelta) {
          onToken?.({ contentDelta, thinkingDelta });
        }
      } catch {
        // 不完全なJSON行は無視
      }
    }
  }

  if (buffer.trim()) {
    try {
      const chunk = JSON.parse(buffer.trim()) as {
        message?: { content?: string; thinking?: string };
      };
      const contentDelta = chunk.message?.content;
      const thinkingDelta = chunk.message?.thinking;
      if (contentDelta) {
        fullContent += contentDelta;
      }
      if (contentDelta || thinkingDelta) {
        onToken?.({ contentDelta, thinkingDelta });
      }
    } catch {
      // 無視
    }
  }

  return fullContent;
}

/**
 * Ollama `/api/chat` (Structured Outputs) を用いて1リクエストでブックマーク解析を実行する
 * コンテキスト長超過エラー時は段階的にプロンプトを短縮してリトライする
 */
export async function analyzeBookmarkWithOllama(params: {
  endpoint: string;
  model: string;
  url: string;
  originalTitle: string;
  extractedTitle: string;
  description: string;
  textContent: string;
  folders: FolderNode[];
  callbacks?: OllamaStreamCallbacks;
  signal?: AbortSignal;
}): Promise<OllamaAnalysisResult> {
  const baseUrl = params.endpoint.replace(/\/+$/, '');
  const queryText = `${params.originalTitle} ${params.extractedTitle} ${params.description} ${params.url}`;

  const systemPrompt = [
    'ブックマーク整理AIとして、ページ情報と既存フォルダ一覧から最適な分類・要約をJSONで出力してください。',
    'ルール: すべて日本語。targetFolderIdは一覧のidのみ指定（該当なしはnull＋suggestedNewFolderPathに新規パス）。cleanedTitleは装飾を除いた簡潔なタイトル。summaryは40〜60字の箇条書き3つ。tagsは3〜5個。confidenceは0.0〜1.0。reasonは選定理由1文。',
  ].join('\n');

  let lastError: Error | null = null;

  for (let i = 0; i < RETRY_STAGES.length; i++) {
    const stage = RETRY_STAGES[i];
    const selectedFolders = selectRelevantFolders(
      params.folders,
      queryText,
      stage.maxFolders,
      stage.maxFolderChars,
    );
    const folderLines =
      selectedFolders.length > 0
        ? selectedFolders.map((f) => `${f.id}: ${f.path}`).join('\n')
        : '(既存フォルダなし)';

    const bodySnippet =
      stage.maxBodyChars > 0
        ? params.textContent.slice(0, stage.maxBodyChars)
        : '';

    const userPrompt = [
      `## 既存フォルダ一覧 (id: path)\n${folderLines}`,
      `## 対象ページ`,
      `- URL: ${params.url}`,
      `- タイトル: ${params.extractedTitle || params.originalTitle}`,
      params.description ? `- 説明: ${params.description.slice(0, 200)}` : '',
      bodySnippet
        ? `- 本文:\n${bodySnippet}`
        : '- 本文: (タイトルとURLから推論してください)',
    ]
      .filter(Boolean)
      .join('\n');

    params.callbacks?.onRequestStart?.({
      model: params.model,
      endpoint: baseUrl,
      promptText: `[System]\n${systemPrompt}\n\n[User]\n${userPrompt}`,
      stageIndex: i + 1,
      folderCount: selectedFolders.length,
      bodyChars: bodySnippet.length,
      numCtx: stage.numCtx,
    });

    const payload: Record<string, unknown> = {
      model: params.model,
      stream: true,
      format: ANALYSIS_JSON_SCHEMA,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };

    if (stage.numCtx) {
      payload.options = { num_ctx: stage.numCtx };
    }

    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    // リクエスト単位のタイムアウト（120秒）と外部中断シグナルを統合
    const requestController = new AbortController();
    const timeoutId = setTimeout(() => requestController.abort(), 120_000);
    const onExternalAbort = () => requestController.abort();
    params.signal?.addEventListener('abort', onExternalAbort, { once: true });

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: requestController.signal,
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const isContextError =
          response.status === 400 && errText.toLowerCase().includes('context length');
        lastError = new Error(
          `Ollama APIエラー (HTTP ${response.status}): ${errText || response.statusText}`,
        );
        if (isContextError && i + 1 < RETRY_STAGES.length) {
          params.callbacks?.onRetry?.(
            'コンテキスト長超過のためプロンプトを短縮して再試行します',
            i + 2,
          );
          continue;
        }
        throw lastError;
      }

      const content = await readOllamaChatStream(
        response,
        params.callbacks?.onToken,
        requestController.signal,
      );
      if (!content) {
        throw new Error('Ollamaからの応答が空でした。');
      }

      const parsed = JSON.parse(content) as Partial<OllamaAnalysisResult>;
    const validFolderIds = new Set(params.folders.map((f) => f.id));

    const targetFolderId =
      parsed.targetFolderId && validFolderIds.has(parsed.targetFolderId)
        ? parsed.targetFolderId
        : null;

    const summary = Array.isArray(parsed.summary)
      ? parsed.summary.map((s) => String(s).trim()).filter(Boolean).slice(0, 3)
      : [];
    while (summary.length < 3) {
      summary.push('要約情報が不足しています。');
    }

    const tags = Array.isArray(parsed.tags)
      ? parsed.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
      : [];

    const rawConfidence =
      typeof parsed.confidence === 'number' ? parsed.confidence : 0.5;
    const confidence = Math.max(0, Math.min(1, rawConfidence));

      return {
        targetFolderId,
        suggestedNewFolderPath: targetFolderId
          ? null
          : parsed.suggestedNewFolderPath?.trim() || null,
        cleanedTitle: parsed.cleanedTitle?.trim() || params.originalTitle,
        summary,
        tags,
        confidence,
        reason: parsed.reason?.trim() || 'ページ内容とタイトルに基づいて分類しました。',
      };
    } finally {
      clearTimeout(timeoutId);
      params.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  throw lastError ?? new Error('Ollama API呼び出しに失敗しました。');
}
