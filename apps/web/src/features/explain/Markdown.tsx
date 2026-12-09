import { createContext, Fragment, memo, useContext, useState, type ReactNode } from 'react';

/** Dependency-free markdown renderer for the subset AI answers use: headings, lists, code, tables, bold. */
export function Markdown({
  content,
  onOpenFile,
}: {
  content: string;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const { settled, tail } = splitSettled(content);
  return (
    <FileLinkContext.Provider value={onOpenFile ?? null}>
      <div className="text-[14.5px] leading-7 text-foreground/90">
        <SettledBlocks text={settled} />
        {renderBlocks(tail)}
      </div>
    </FileLinkContext.Provider>
  );
}

/** Splits markdown at the last blank line that sits OUTSIDE a code fence. */
export function splitSettled(md: string): { settled: string; tail: string } {
  const text = md.replace(/\r\n/g, '\n');
  let inFence = false;
  let boundary = -1;
  let lineStart = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (i < text.length && text[i] !== '\n') continue;
    const line = text.slice(lineStart, i);
    if (line.trimStart().startsWith('```')) inFence = !inFence;
    else if (!inFence && line.trim() === '' && lineStart > 0) boundary = lineStart;
    lineStart = i + 1;
  }
  if (boundary <= 0) return { settled: '', tail: text };
  return { settled: text.slice(0, boundary), tail: text.slice(boundary) };
}

/** Finished blocks; re-renders only when the settled text itself changes. */
const SettledBlocks = memo(function SettledBlocks({ text }: { text: string }) {
  return <>{text ? renderBlocks(text) : null}</>;
});

/** Passed through context rather than down every render helper. */
const FileLinkContext = createContext<((path: string, line?: number) => void) | null>(null);

/** Inline code that is a file reference: `src/App.tsx`, `src/App.tsx:42`, `package.json`. */
const FILE_CITATION =
  /^([\w.-]+(?:\/[\w.-]+)*\.(?:tsx?|jsx?|mjs|cjs|json|css|scss|md|html|ya?ml|prisma|sql))(?::(\d+))?(?::\d+)?$/;

/** True for a markdown table's |---|:--:| separator row. */
function isTableSeparator(line: string | undefined): boolean {
  if (!line) return false;
  const t = line.trim();
  return t.startsWith('|') && /^\|[\s:|-]+\|?$/.test(t) && t.includes('-');
}

/** Splits "| a | b |" into its cells, dropping the outer pipes. */
function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/** A code sample with its language and a copy action. */
function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
    }
  };

  return (
    <div className="group relative my-4 overflow-hidden rounded-xl border border-border bg-code">
      <div className="flex items-center justify-between border-b border-border/60 px-3.5 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-wider text-subtle">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void copy()}
          className="rounded px-1.5 py-0.5 text-[11px] font-medium text-subtle opacity-0 transition-all hover:bg-surface-raised hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-relaxed text-foreground/90">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderBlocks(md: string): ReactNode[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.trimStart().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trimStart().startsWith('```')) {
        code.push(lines[i]!);
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push(<CodeBlock key={key++} code={code.join('\n')} lang={lang} />);
      continue;
    }

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <h4
          key={key++}
          className="mb-2 mt-6 text-[15.5px] font-semibold tracking-tight text-foreground first:mt-0"
        >
          {renderInline(heading[2]!)}
        </h4>,
      );
      i += 1;
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="my-6 border-border" />);
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) {
        quoted.push(lines[i]!.replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={key++}
          className="my-4 rounded-r border-l-2 border-primary/60 bg-surface-raised/40 py-2 pl-3.5 pr-3 text-muted"
        >
          {renderInline(quoted.join(' '))}
        </blockquote>,
      );
      continue;
    }

    if (line.trimStart().startsWith('|') && isTableSeparator(lines[i + 1])) {
      const header = splitRow(line);
      i += 2; // header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trimStart().startsWith('|')) {
        rows.push(splitRow(lines[i]!));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="my-4 overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-border bg-surface-raised/60">
                {header.map((cell, c) => (
                  <th key={c} className="px-3 py-2 text-left font-semibold text-foreground">
                    {renderInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r} className="border-b border-border/60 last:border-0">
                  {header.map((_, c) => (
                    <td key={c} className="px-3 py-2 align-top text-muted">
                      {renderInline(row[c] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: { text: string; depth: number; done?: boolean }[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        const raw = lines[i]!;
        const indent = /^(\s*)/.exec(raw)![1]!.replace(/\t/g, '  ').length;
        let text = raw.replace(/^\s*[-*]\s+/, '');
        const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
        const done = task ? task[1] !== ' ' : undefined;
        if (task) text = task[2]!;
        items.push({ text, depth: Math.min(Math.floor(indent / 2), 3), ...(task ? { done } : {}) });
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="my-3.5 ml-1 space-y-2">
          {items.map((item, idx) => (
            <li
              key={idx}
              className="flex gap-2"
              style={item.depth > 0 ? { paddingLeft: `${item.depth * 1.1}rem` } : undefined}
            >
              {item.done === undefined ? (
                <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-subtle" />
              ) : (
                <span className="mt-0.5 shrink-0 text-[11px] text-primary">
                  {item.done ? '☑' : '☐'}
                </span>
              )}
              <span>{renderInline(item.text)}</span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={key++} className="my-3.5 ml-1 space-y-2">
          {items.map((item, idx) => (
            <li key={idx} className="flex gap-2.5">
              <span className="text-xs font-medium tabular-nums text-subtle">{idx + 1}.</span>
              <span>{renderInline(item)}</span>
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !lines[i]!.trimStart().startsWith('```') &&
      !/^(#{1,4})\s+/.test(lines[i]!) &&
      !/^\s*[-*]\s+/.test(lines[i]!) &&
      !/^\s*\d+\.\s+/.test(lines[i]!)
    ) {
      para.push(lines[i]!);
      i += 1;
    }
    blocks.push(
      <p key={key++} className="my-3.5 first:mt-0 last:mb-0">
        {renderInline(para.join(' '))}
      </p>,
    );
  }

  return blocks;
}

/** Inline formatting: `code` and **bold**. */
function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex =
    /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\[[^\]]+\]\([^)\s]+\)|(?<![\w*])\*[^*\n]+\*(?![\w*])|(?<![\w_])_[^_\n]+_(?![\w_]))/g;
  let last = 0;
  let key = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) parts.push(<Fragment key={key++}>{text.slice(last, match.index)}</Fragment>);
    const token = match[0];
    if (token.startsWith('`')) {
      parts.push(<InlineCode key={key++} text={token.slice(1, -1)} />);
    } else if (token.startsWith('~~')) {
      parts.push(
        <s key={key++} className="text-subtle">
          {token.slice(2, -2)}
        </s>,
      );
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token)!;
      const href = m[2]!;
      const safe = /^https?:\/\//i.test(href);
      parts.push(
        safe ? (
          <a
            key={key++}
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="text-primary underline underline-offset-2 hover:text-primary/80"
          >
            {m[1]}
          </a>
        ) : (
          <Fragment key={key++}>{m[1]}</Fragment>
        ),
      );
    } else if (token.startsWith('*') || token.startsWith('_')) {
      parts.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else {
      parts.push(
        <strong key={key++} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    }
    last = regex.lastIndex;
  }
  if (last < text.length) parts.push(<Fragment key={key++}>{text.slice(last)}</Fragment>);
  return parts;
}

/** Inline code, as a button when it names a file the viewer can open. */
function InlineCode({ text }: { text: string }) {
  const onOpenFile = useContext(FileLinkContext);
  const match = onOpenFile ? FILE_CITATION.exec(text.trim()) : null;
  const className = 'rounded bg-surface-raised px-1 py-0.5 font-mono text-[0.8em] text-accent';

  if (!match) return <code className={className}>{text}</code>;

  const path = match[1]!;
  const line = match[2] ? Number(match[2]) : undefined;
  return (
    <button
      type="button"
      onClick={() => onOpenFile!(path, line)}
      title={`Open ${path}${line ? ` at line ${line}` : ''}`}
      className={`${className} cursor-pointer underline decoration-dotted decoration-from-font underline-offset-2 transition-colors hover:bg-primary/15 hover:text-primary`}
    >
      {text}
    </button>
  );
}
