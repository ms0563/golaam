// ─────────────────────────────────────────────────────────────────────────────
// Markdown, read once: its blocks and the words of each line
// ─────────────────────────────────────────────────────────────────────────────
// The page's own Markdown reading (chat-format.mjs renderMarkdown draws these
// blocks as HTML), and the documents' (board "Save as PDF, Word or Markdown":
// golaam/src/services/documents writes them as LaTeX and Word). One reading,
// so the page, the PDF and the Word file never disagree about what a report
// says. Hand-rolled, as the page's always was: it ships zero dependencies, and
// the subset models write is narrow. Works on the text as written; escaping is
// each writer's own business.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A link's destination that is a file on this machine (a page cannot open it):
 * where it is, from the destination, never the label. Null for anything else.
 */
export function localPath(url, label) {
  let path = url;
  if (/^file:\/\//i.test(path)) {
    path = path.replace(/^file:\/\//i, '');
    if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
  }
  const name = s => s.split(/[\\/]/).pop();
  if (/^[A-Za-z]:[\\/]/.test(path)) return path.replace(/\//g, '\\');
  if (/^(\/|~\/)/.test(path) && name(path) && name(path) === name(label)) return path;
  return null;
}

const FENCE = /```([\w-]*)\n?([\s\S]*?)```/g;
const SEPARATOR = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/**
 * The blocks: headings, paragraphs (their lines), lists, quotes, rules, tables,
 * fenced code (by number, its text in `fences`). A fence written inside a
 * paragraph stays in the paragraph's line as "\u0000FENCEn\u0000".
 */
export function markdownBlocks(text) {
  const fences = [];
  const t = String(text ?? '').replace(FENCE, (_, lang, body) => {
    fences.push({ lang, body: body.replace(/\n$/, '') });
    return `\u0000FENCE${fences.length - 1}\u0000`;
  });
  const lines = t.split('\n');
  const blocks = [];
  let para = [];
  let list = null;
  const flushPara = () => {
    if (para.length) blocks.push({ type: 'para', lines: para });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list);
    list = null;
  };
  const flushAll = () => { flushPara(); flushList(); };

  // Indexed: a table is one only if the line after its header is a separator.
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li].trimEnd();
    if (line.includes('|') && li + 1 < lines.length && SEPARATOR.test(lines[li + 1].trim())) {
      const cells = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const align = cells(lines[li + 1]).map(c => (/^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : ''));
      const head = cells(line);
      const rows = [];
      let j = li + 2;
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) {
        const r = cells(lines[j]);
        rows.push(head.map((_, i) => r[i] ?? ''));
        j++;
      }
      flushAll();
      blocks.push({ type: 'table', align, head, rows });
      li = j - 1;
      continue;
    }
    const fence = /^\u0000FENCE(\d+)\u0000$/.exec(line.trim());
    if (fence) { flushAll(); blocks.push({ type: 'fence', index: Number(fence[1]) }); continue; }
    if (!line.trim()) { flushAll(); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flushAll(); blocks.push({ type: 'heading', level: h[1].length, text: h[2] }); continue; }
    if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) { flushAll(); blocks.push({ type: 'hr' }); continue; }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) { flushAll(); blocks.push({ type: 'quote', text: quote[1] }); continue; }
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      if (list && list.ordered !== Boolean(ol && !ul)) flushList();
      if (!list) list = { type: 'list', ordered: Boolean(ol && !ul), items: [] };
      list.items.push((ul || ol)[1]);
      continue;
    }
    flushList();
    para.push(line);
  }
  flushAll();
  return { blocks, fences };
}

/** The blocks for a document: fenced code as code blocks, one written inside a paragraph too. */
export function documentBlocks(text) {
  const { blocks, fences } = markdownBlocks(text);
  const out = [];
  for (const b of blocks) {
    if (b.type === 'fence') {
      const f = fences[b.index];
      out.push({ type: 'code', lang: f.lang, text: f.body });
      continue;
    }
    if (b.type !== 'para' || !b.lines.some(l => l.includes('\u0000FENCE'))) {
      out.push(b);
      continue;
    }
    let lines = [];
    const flush = () => {
      if (lines.length) out.push({ type: 'para', lines });
      lines = [];
    };
    for (const line of b.lines) {
      const parts = line.split(/\u0000FENCE(\d+)\u0000/);
      parts.forEach((part, k) => {
        if (k % 2) {
          flush();
          const f = fences[Number(part)];
          out.push({ type: 'code', lang: f.lang, text: f.body });
        } else if (part.trim()) lines.push(part.trim());
      });
    }
    flush();
  }
  return out;
}

/**
 * The words of one line, as spans: { text, bold, italic, strike, code, href }.
 * The same rules the page's renderInline (chat-format.mjs) draws by: code spans
 * first, backslash escapes, links (web and mail only; a file here shows where it
 * is), then bold, italic (asterisks hugging their words), struck out.
 */
export function inlineSpans(line) {
  const held = [];
  const hold = span => `\u0000${held.push(span) - 1}\u0000`;
  let t = String(line ?? '').replace(/`([^`\n]+)`/g, (_, c) => hold({ text: c, code: true }));
  t = t.replace(/\\([!-\/:-@\[-`{-~])/g, (_, c) => hold({ text: c }));
  const links = [];
  t = t.replace(/\[([^\]\n]+)\]\((?:<([^\n]*?)>|([^)\s]+))\)/g, (whole, label, bracketed, bare) => {
    const url = bracketed ?? bare;
    if (/^(https?:\/\/|mailto:)/i.test(url)) return `\u0001l${links.push(url.replace(/ /g, '%20')) - 1}\u0004${label}\u0002l`;
    const path = localPath(url, label);
    return path ? hold({ text: path, code: true }) : whole;
  });
  t = t.replace(/\*\*([^*\n]+)\*\*/g, (_, c) => `\u0001b${c}\u0002b`);
  t = t.replace(/(^|[^*\w])\*(\S[^*\n]*?\S|\S)\*(?!\*)/g, (_, pre, c) => `${pre}\u0001i${c}\u0002i`);
  // Underscores too, only at a word's edge (snake_case is a word).
  t = t.replace(/(^|[^\w_])_(\S[^_\n]*?\S|\S)_(?![\w_])/g, (_, pre, c) => `${pre}\u0001i${c}\u0002i`);
  t = t.replace(/(^|[^~])~~([^~\n]+)~~/g, (_, pre, c) => `${pre}\u0001s${c}\u0002s`);

  const spans = [];
  const on = { bold: false, italic: false, strike: false, href: '' };
  const push = (text, extra = {}) => {
    if (!text) return;
    const span = { text, ...(on.bold ? { bold: true } : {}), ...(on.italic ? { italic: true } : {}), ...(on.strike ? { strike: true } : {}), ...(on.href ? { href: on.href } : {}), ...extra };
    const last = spans.at(-1);
    const same = last && !span.code && !last.code && ['bold', 'italic', 'strike', 'href'].every(k => last[k] === span[k]);
    if (same) last.text += text;
    else spans.push(span);
  };
  const NAMES = { b: 'bold', i: 'italic', s: 'strike' };
  let text = '';
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if (c === '\u0000') {
      const end = t.indexOf('\u0000', k + 1);
      const span = held[Number(t.slice(k + 1, end))];
      push(text);
      text = '';
      if (span.code) push(span.text, { code: true });
      else push(span.text);
      k = end;
    } else if (c === '\u0001' || c === '\u0002') {
      push(text);
      text = '';
      const kind = t[k + 1];
      if (kind === 'l' && c === '\u0001') {
        const end = t.indexOf('\u0004', k);
        on.href = links[Number(t.slice(k + 2, end))];
        k = end;
      } else {
        if (kind === 'l') on.href = '';
        else on[NAMES[kind]] = c === '\u0001';
        k++;
      }
    } else text += c;
  }
  push(text);
  return spans;
}
