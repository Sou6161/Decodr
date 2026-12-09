import { useMemo, useState } from 'react';

/** How many matches to render. */
const MAX_SUGGESTIONS = 50;

export interface MentionState {
  /** Paths to offer, best match first. Empty when the menu should be hidden. */
  suggestions: string[];
  /** How many matched in total, which may exceed what is rendered. */
  total: number;
  /** Which suggestion is selected, for arrow keys and Enter. */
  active: number;
  setActive: (i: number) => void;
  /** Replaces the partial mention at the caret with a full path. */
  accept: (path: string) => { value: string; caret: number } | null;
  /** True while the menu is open, so the composer can route Enter to it. */
  open: boolean;
  close: () => void;
}

/** Finds the mention being typed at the caret. */
function activeToken(value: string, caret: number): { start: number; query: string } | null {
  const upto = value.slice(0, caret);
  const at = upto.lastIndexOf('@');
  if (at === -1) return null;
  if (at > 0 && !/[\s(["']/.test(value[at - 1]!)) return null;

  const query = upto.slice(at + 1);
  if (/[\s]/.test(query)) return null;
  return { start: at, query };
}

/** Source files people actually mean when they point at something, ranked above config and generated noise. */
const INTERESTING = /\.(tsx|jsx|ts|js)$/i;
const BORING = /(^|\/)(\.|dist\/|build\/|coverage\/)|\.(json|lock|md|ya?ml|txt|example)$/i;

/** Ranks paths against what has been typed: filename matches beat path matches. */
function rank(paths: string[], query: string): { matches: string[]; total: number } {
  const q = query.toLowerCase();

  if (q.length === 0) {
    const ordered = [...paths].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
    return { matches: ordered.slice(0, MAX_SUGGESTIONS), total: paths.length };
  }

  const scored: { path: string; score: number }[] = [];
  for (const path of paths) {
    const lower = path.toLowerCase();
    const file = lower.slice(lower.lastIndexOf('/') + 1);
    const score = file.startsWith(q) ? 3 : file.includes(q) ? 2 : lower.includes(q) ? 1 : 0;
    if (score > 0) scored.push({ path, score });
  }
  const sorted = scored
    .sort((a, b) => b.score - a.score || weight(b.path) - weight(a.path) || a.path.length - b.path.length)
    .map((x) => x.path);
  return { matches: sorted.slice(0, MAX_SUGGESTIONS), total: sorted.length };
}

/** Higher sorts earlier: real source first, config and dotfiles last. */
function weight(path: string): number {
  if (BORING.test(path)) return 0;
  return INTERESTING.test(path) ? 2 : 1;
}

export function useMentions(
  value: string,
  caret: number,
  paths: string[],
): MentionState {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const token = activeToken(value, caret);

  const query = token?.query ?? null;
  const { matches: suggestions, total } = useMemo(
    () => (query === null ? { matches: [], total: 0 } : rank(paths, query)),
    [query, paths],
  );

  const [active, setActive] = useState(0);
  const open = suggestions.length > 0 && dismissed !== token?.query;

  return {
    suggestions,
    total,
    active: Math.min(active, Math.max(suggestions.length - 1, 0)),
    setActive,
    open,
    close: () => setDismissed(token?.query ?? null),
    accept: (path: string) => {
      if (!token) return null;
      const before = value.slice(0, token.start);
      const after = value.slice(caret);
      const inserted = `@${path} `;
      setActive(0);
      return { value: `${before}${inserted}${after}`, caret: before.length + inserted.length };
    },
  };
}
