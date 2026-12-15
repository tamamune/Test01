import { describe, expect, it } from 'vitest';
import type { FolderNode } from '../../types';
import { selectRelevantFolders } from '../ollama';

describe('Ollama フォルダ絞り込み', () => {
  it('関連フォルダを優先し、最大件数・最大文字数以内に収める', () => {
    const folders: FolderNode[] = [
      { id: '1', title: '仕事', path: '仕事/経理' },
      { id: '2', title: '旅行', path: '趣味/旅行/北海道' },
      { id: '3', title: '料理', path: '生活/レシピ' },
      { id: '4', title: 'ライトアップ', path: 'イベント/函館/Winter Lights' },
    ];

    const selected = selectRelevantFolders(
      folders,
      'Hakodate Winter Lights 北海道 旅行',
      2,
      200,
    );

    expect(selected.length).toBe(2);
    expect(selected.map((f) => f.id)).toContain('2');
    expect(selected.map((f) => f.id)).toContain('4');
  });
});
