import React, { useEffect, useRef, useState } from 'react';
import katex from 'katex';
import { fetchMediaObjectUrl } from '../../lib/convertFromClient';

interface MarkdownKatexPreviewProps {
  content: string;
  imagePaths?: string[];
  className?: string;
}

const InlineFormatted: React.FC<{ text: string }> = ({ text }) => {
  // Split inline math ($...$), inline code (`...`), bold (**...**), italic (*...*), links ![alt](src)
  const tokenRe =
    /(\$[^$\n]+?\$|`[^`\n]+?`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*)/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const tok = match[0];
    if (tok.startsWith('$') && tok.endsWith('$')) {
      const expr = tok.slice(1, -1);
      const html = katex.renderToString(expr, {
        displayMode: false,
        throwOnError: false,
        strict: false,
      });
      parts.push(
        <span
          key={k++}
          className="inline-block align-middle"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      parts.push(
        <code
          key={k++}
          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-indigo-700 dark:bg-slate-800 dark:text-indigo-300"
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      parts.push(
        <strong key={k++} className="font-semibold text-slate-900 dark:text-slate-100">
          {tok.slice(2, -2)}
        </strong>
      );
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      parts.push(<em key={k++}>{tok.slice(1, -1)}</em>);
    }
    lastIdx = match.index + tok.length;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return <>{parts}</>;
};

export const MarkdownKatexPreview: React.FC<MarkdownKatexPreviewProps> = ({
  content,
  imagePaths = [],
  className = '',
}) => {
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const urlsRef = useRef<string[]>([]);

  useEffect(() => {
    for (const u of urlsRef.current) {
      URL.revokeObjectURL(u);
    }
    urlsRef.current = [];

    if (!imagePaths || imagePaths.length === 0) {
      setImageMap({});
      return;
    }

    let cancelled = false;
    const load = async () => {
      const next: Record<string, string> = {};
      for (const fullPath of imagePaths.slice(0, 20)) {
        const name = fullPath.split(/[\\/]/).pop();
        if (!name) continue;
        try {
          const url = await fetchMediaObjectUrl(fullPath);
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          urlsRef.current.push(url);
          next[name] = url;
        } catch {
          // Ignore unavailable thumbnail stream
        }
      }
      if (!cancelled) {
        setImageMap(next);
      }
    };
    load();

    return () => {
      cancelled = true;
    };
  }, [imagePaths]);

  useEffect(() => {
    return () => {
      for (const u of urlsRef.current) {
        URL.revokeObjectURL(u);
      }
      urlsRef.current = [];
    };
  }, []);

  // Normalize LaTeX \begin{equation*}...\end{equation*} blocks so they render in KaTeX too
  const normalized = content.replace(
    /\\begin\{equation\*?\}([\s\S]*?)\\end\{equation\*?\}/g,
    (_m, inner) => `$$\n${String(inner).trim()}\n$$`
  );

  const lines = normalized.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={key++}
          className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] text-slate-100 dark:border-slate-700"
        >
          {codeLines.join('\n')}
        </pre>
      );
      continue;
    }

    // Display math $$ ... $$
    if (trimmed.startsWith('$$')) {
      let expr = '';
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        expr = trimmed.slice(2, -2).trim();
        i += 1;
      } else {
        const mathLines: string[] = [];
        const rest = trimmed.slice(2).trim();
        if (rest) mathLines.push(rest);
        i += 1;
        while (i < lines.length && !lines[i].trim().endsWith('$$')) {
          mathLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          const endPart = lines[i].trim().slice(0, -2).trim();
          if (endPart) mathLines.push(endPart);
          i += 1;
        }
        expr = mathLines.join('\n').trim();
      }
      const html = katex.renderToString(expr, {
        displayMode: true,
        throwOnError: false,
        strict: false,
      });
      blocks.push(
        <div
          key={key++}
          className="overflow-x-auto rounded-xl bg-slate-50 px-3 py-2 text-center dark:bg-slate-950/60"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(
        <hr key={key++} className="my-2 border-slate-200 dark:border-slate-800" />
      );
      i += 1;
      continue;
    }

    // Headings
    const hMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2];
      const cls =
        level === 1
          ? 'text-lg font-bold text-slate-900 dark:text-slate-100'
          : level === 2
          ? 'text-base font-bold text-slate-900 dark:text-slate-100'
          : 'text-sm font-semibold text-slate-800 dark:text-slate-200';
      blocks.push(
        <div key={key++} className={cls}>
          <InlineFormatted text={text} />
        </div>
      );
      i += 1;
      continue;
    }

    // Image link ![alt](path)
    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch) {
      const alt = imgMatch[1] || 'Extracted figure';
      const base = imgMatch[2].replace(/\\/g, '/').split('/').pop() ?? '';
      const blobUrl = imageMap[base];
      blocks.push(
        blobUrl ? (
          <figure
            key={key++}
            className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-center dark:border-slate-800 dark:bg-slate-950"
          >
            <img
              src={blobUrl}
              alt={alt}
              className="mx-auto max-h-56 rounded object-contain"
            />
          </figure>
        ) : (
          <div
            key={key++}
            className="rounded-lg bg-slate-100 px-3 py-1.5 text-[11px] text-slate-500 dark:bg-slate-800"
          >
            [Image: {imgMatch[2]}]
          </div>
        )
      );
      i += 1;
      continue;
    }

    // Markdown table
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|?[\s:-]+\|[\s|:-]+$/.test(lines[i + 1].trim())
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-800">
                {headers.map((h, idx) => (
                  <th
                    key={idx}
                    className="border border-slate-200 px-2.5 py-1.5 text-left font-semibold text-slate-800 dark:border-slate-700 dark:text-slate-100"
                  >
                    <InlineFormatted text={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="border border-slate-200 px-2.5 py-1.5 text-slate-700 dark:border-slate-700 dark:text-slate-300"
                    >
                      <InlineFormatted text={row[cIdx] ?? ''} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Bullet / numbered lists
    if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const items: string[] = [];
      while (
        i < lines.length &&
        (/^[-*+]\s+/.test(lines[i].trim()) || /^\d+\.\s+/.test(lines[i].trim()))
      ) {
        items.push(lines[i].trim().replace(/^([-*+]|\d+\.)\s+/, ''));
        i += 1;
      }
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag
          key={key++}
          className={`space-y-1 pl-5 text-xs text-slate-700 dark:text-slate-300 ${
            ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {items.map((it, idx) => (
            <li key={idx}>
              <InlineFormatted text={it} />
            </li>
          ))}
        </ListTag>
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={key++}
          className="border-l-2 border-indigo-500 bg-indigo-50/50 px-3 py-1.5 text-xs italic text-slate-700 dark:bg-indigo-950/30 dark:text-slate-300"
        >
          <InlineFormatted text={quoteLines.join(' ')} />
        </blockquote>
      );
      continue;
    }

    // Standard paragraph
    const paraLines: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s|```|\$\$|[-*+]\s|\d+\.\s|>|\||---)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p
        key={key++}
        className="text-xs leading-relaxed text-slate-700 dark:text-slate-300"
      >
        <InlineFormatted text={paraLines.join(' ')} />
      </p>
    );
  }

  return <div className={`space-y-3 ${className}`}>{blocks}</div>;
};
