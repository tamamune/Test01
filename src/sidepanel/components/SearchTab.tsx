import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Search, Tag, Trash2 } from 'lucide-react';
import { getAllBookmarkMetas } from '../../lib/db';
import { deleteBookmarkAndMeta } from '../../lib/tsundoku';
import type { BookmarkMeta } from '../../types';

interface SearchTabProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
  onRefreshBadge: () => void;
}

export function SearchTab({ onNotify, onRefreshBadge }: SearchTabProps) {
  const [metas, setMetas] = useState<BookmarkMeta[]>([]);
  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const load = async () => {
    const all = await getAllBookmarkMetas();
    setMetas(all.sort((a, b) => b.addedAt - a.addedAt));
  };

  useEffect(() => {
    void load();
  }, []);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of metas) {
      for (const t of m.tags) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([tag]) => tag);
  }, [metas]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return metas.filter((m) => {
      if (selectedTag && !m.tags.includes(selectedTag)) return false;
      if (!q) return true;
      return (
        m.cleanedTitle.toLowerCase().includes(q) ||
        m.url.toLowerCase().includes(q) ||
        m.summary.some((s) => s.toLowerCase().includes(q)) ||
        m.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [metas, query, selectedTag]);

  const handleDelete = async (id: string) => {
    await deleteBookmarkAndMeta(id);
    await load();
    onRefreshBadge();
    onNotify('success', 'ブックマークを削除しました。');
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute top-2.5 left-2.5 h-4 w-4 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="タイトル・要約・タグ・URLで検索..."
          className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-8 text-xs focus:border-indigo-500 focus:outline-none"
        />
      </div>

      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {allTags.map((tag) => {
            const active = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(active ? null : tag)}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                }`}
              >
                <Tag className="h-2.5 w-2.5" />
                {tag}
              </button>
            );
          })}
        </div>
      )}

      <div className="text-[11px] text-slate-500">{filtered.length}件表示</div>

      <ul className="space-y-2">
        {filtered.map((item) => (
          <li
            key={item.bookmarkId}
            className="rounded-lg border border-slate-200 bg-white p-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline"
              >
                <span>{item.cleanedTitle}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              <button
                type="button"
                onClick={() => void handleDelete(item.bookmarkId)}
                className="text-slate-400 hover:text-rose-600"
                title="削除"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-0.5 truncate text-[11px] text-slate-400">{item.url}</div>
            {item.summary.length > 0 && (
              <p className="mt-1.5 text-[11px] text-slate-600">
                {item.summary.join(' / ')}
              </p>
            )}
            {item.tags.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {item.tags.map((t) => (
                  <span
                    key={t}
                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
