// ─────────────────────────────────────────────────────────────────────────────
// A research report, drawn to be read (board "Reading a research report";
// R1b a reading view, R2a a source number names its source and opens it,
// R3a the terminal drawn properly too)
// ─────────────────────────────────────────────────────────────────────────────
// Every report has one shape (src/commands/research/ResearchOrchestrator.ts):
// Summary, Key Findings, Details, Sources (a numbered list of links), with
// "[7]" in the text meaning source 7. The page draws it with the chat's own
// renderer (chat-format.mjs renderMarkdown: escaped, links only to http(s)),
// then gives its headings places to jump to and turns each [n] into a small
// link to source n; the terminal gets the same report as lines it can colour
// (golaam/terminal, ReportView). The reading view itself: report-reader.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml, renderInline } from '../chat-format.mjs';

const SOURCE_LINE = /^\s*(?:\[(\d{1,3})\]|(\d{1,3})[.)])\s*\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/;

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** The report's sources by number: { n, title, url, host }. */
export function parseSources(md) {
  const sources = new Map();
  const at = String(md ?? '').search(/^##\s+sources\b/im);
  if (at < 0) return sources;
  for (const line of String(md).slice(at).split(/\r?\n/).slice(1)) {
    if (/^##\s/.test(line)) break;
    const m = SOURCE_LINE.exec(line);
    if (!m) continue;
    const n = Number(m[1] ?? m[2]);
    if (!sources.has(n)) sources.set(n, { n, title: m[3].trim(), url: m[4], host: hostOf(m[4]) });
  }
  return sources;
}

const slug = text => text.toLowerCase().replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

/**
 * The page's drawing: { html, contents: [{ id, title }], sources }. Each [n]
 * with a source becomes a small link that names it (hover) and opens it in a
 * new tab; one without a source, or inside code or a link, stays as written.
 */
export function reportHtml(md, renderMarkdown) {
  const sources = parseSources(md);
  const contents = [];
  const taken = new Set();
  // The headings are drawn here: the chat's renderer flattens every level to
  // one small heading (right in a chat bubble), which loses a report's shape.
  // "#"/"##" are sections (h2, with a place to jump to), "###" a part (h3),
  // deeper h4; the text between them goes through the chat's renderer.
  const lines = String(md ?? '').split(/\r?\n/);
  const top = Math.min(...lines.map(l => /^(#{1,6})\s/.exec(l)?.[1].length ?? 9), 9);
  const parts = [];
  let body = [];
  let fence = false;
  const flush = () => { if (body.join('').trim()) parts.push(renderMarkdown(body.join('\n'))); body = []; };
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = fence ? null : /^(#{1,6})\s+(.*)$/.exec(line);
    if (!h) { body.push(line); continue; }
    flush();
    const inner = renderInline(escapeHtml(h[2].trim()));
    const depth = h[1].length - top;
    if (depth > 0) { parts.push(depth === 1 ? `<h3>${inner}</h3>` : `<h4>${inner}</h4>`); continue; }
    let id = `report-${slug(inner) || 'part'}`;
    while (taken.has(id)) id += '-2';
    taken.add(id);
    contents.push({ id, title: h[2].trim().replace(/\*\*|`/g, '') });
    parts.push(`<h2 id="${id}">${inner}</h2>`);
  }
  flush();
  let html = parts.join('');
  let inside = 0;
  html = html.split(/(<[^>]+>)/).map(part => {
    if (part.startsWith('<')) {
      if (/^<(a|code)[\s>]/i.test(part)) inside++;
      else if (/^<\/(a|code)>/i.test(part)) inside = Math.max(0, inside - 1);
      return part;
    }
    if (inside) return part;
    return part.replace(/\[(\d{1,3})\]/g, (whole, digits) => {
      const s = sources.get(Number(digits));
      if (!s) return whole;
      return `<sup class="cite"><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(`${s.n} · ${s.host} — ${s.title}`)}">${s.n}</a></sup>`;
    });
  }).join('');
  return { html, contents, sources };
}

/** Inline markdown as plain words: a link's label, bold and code marks gone. */
const plain = text => text
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
  .replace(/\*\*([^*]+)\*\*/g, '$1')
  // _italic_ at a word's edge, as the page reads it (markdown-blocks.mjs); snake_case is a word.
  .replace(/(^|[^\w_])_(\S[^_\n]*?\S|\S)_(?![\w_])/g, '$1$2')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/\s*((?:\[\d{1,3}\])+)/g, (_, run) => ' ' + run.match(/\[\d{1,3}\]/g).join(' '));

/**
 * The terminal's lines: { kind: heading | sub | bullet | text | source | url | blank, text }.
 * The source numbers stay as [7]; the sources read " 7  site — title" with the address under it.
 */
export function reportLines(md) {
  const out = [];
  let inSources = false;
  const push = (kind, text) => {
    if (kind === 'blank' && (!out.length || out.at(-1).kind === 'blank' || out.at(-1).kind === 'heading' || out.at(-1).kind === 'sub')) return;
    out.push({ kind, text });
  };
  const all = String(md ?? '').split(/\r?\n/);
  const cells = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => plain(c.trim()));
  const isRule = row => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(row ?? '');
  for (let i = 0; i < all.length; i++) {
    const line = all[i].trimEnd();
    // A table: a row of | with a --- row under it. Drawn as aligned columns, its head in bold.
    if (line.includes('|') && isRule(all[i + 1])) {
      const rows = [cells(line)];
      let j = i + 2;
      for (; j < all.length && all[j].includes('|') && all[j].trim(); j++) rows.push(cells(all[j]));
      const widths = rows[0].map((_, c) => Math.max(...rows.map(r => (r[c] ?? '').length)));
      rows.forEach((r, k) => push(k === 0 ? 'tablehead' : 'tablerow', r.map((cell, c) => (c < r.length - 1 ? cell.padEnd(widths[c]) : cell)).join('   ').trimEnd()));
      i = j - 1;
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      inSources = /^sources\b/i.test(h[2].trim());
      push(h[1].length <= 2 ? 'heading' : 'sub', plain(h[2].trim()));
      continue;
    }
    if (!line.trim()) { push('blank', ''); continue; }
    const s = inSources ? SOURCE_LINE.exec(line) : null;
    if (s) {
      const n = String(s[1] ?? s[2]);
      push('source', `${n.padStart(2)}  ${hostOf(s[4])} — ${s[3].trim()}`);
      push('url', `    ${s[4]}`);
      continue;
    }
    const b = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (b) { push('bullet', `• ${plain(b[1])}`); continue; }
    push('text', plain(line.trim()));
  }
  while (out.length && out.at(-1).kind === 'blank') out.pop();
  return out;
}
