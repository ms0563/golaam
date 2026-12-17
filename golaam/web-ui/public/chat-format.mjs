// ─────────────────────────────────────────────────────────────────────────────
// The pure parts of the golaam-web client: markdown, highlighting, formatting,
// and the Play helpers that map a stream to a label or a storage key.
// ─────────────────────────────────────────────────────────────────────────────
//
// WHY A SEPARATE FILE: chat.js cannot be imported. It reaches for ~74 elements
// by id at module scope and registers listeners on load, so a test that
// imported it would need a whole DOM before its first assertion. Everything
// here is input-in, value-out — no document, no window, no storage, no fetch —
// which is what makes it testable at all. See chat-format.test.mjs.
//
// The markdown renderer is hand-rolled rather than pulled from a package
// because this server ships zero dependencies by design; a highlighter usually
// arrives as 300kB of library for four token types. That choice is only safe
// while the escaping rules below hold, which is the main thing the tests guard.
//
// WHAT STAYS IN chat.js: anything reading an element, a module-level mutable
// (providerLabels), or the clock (newSessionId). sourceOptionLabel is the near
// miss — it needed the hidden-addon set passed in rather than read from module
// scope, which is the one signature that changed in this move.

import { localPath, markdownBlocks } from './markdown-blocks.mjs';

// ---------- markdown lite ----------

export const KEYWORDS = new RegExp(
  '\\b(' + [
    'const','let','var','function','return','if','else','for','while','of','in',
    'class','extends','new','this','import','export','from','default','async',
    'await','try','catch','finally','throw','typeof','instanceof','null',
    'undefined','true','false','break','continue','switch','case','delete','yield',
    'def','elif','lambda','pass','raise','with','as','not','and','or','None','True','False',
    'fn','pub','impl','struct','enum','match','mut','use','type','interface','public',
    'private','static','void','int','string','bool','float','end','then','do','local',
  ].join('|') + ')\\b', 'g',
);

/**
 * A deliberately small highlighter: strings, comments, numbers, keywords, calls.
 *
 * Hand-rolled because this server ships zero dependencies, and the usual answer
 * is 300kB of library for five token types. It runs on ALREADY-ESCAPED text and
 * only ever inserts <span class="tok-*">, so it cannot reintroduce markup.
 *
 * Strings and comments are extracted FIRST and restored last — a keyword inside
 * a string, or a quote inside a comment, is not a token, and every naive
 * highlighter gets that wrong.
 */
export function highlightCode(escaped) {
  const held = [];
  const hold = html => { held.push(html); return `\u0000H${held.length - 1}\u0000`; };

  let t = escaped
    // Comments before strings: a // inside a string is handled by the string
    // rule running on what is left, and this order is the cheaper mistake.
    .replace(/(^|[^:])(\/\/[^\n]*)/g, (_, pre, c) => pre + hold(`<span class="tok-com">${c}</span>`))
    .replace(/(\/\*[\s\S]*?\*\/)/g, m => hold(`<span class="tok-com">${m}</span>`))
    .replace(/(^|\n)(\s*#[^\n]*)/g, (_, nl, c) => nl + hold(`<span class="tok-com">${c}</span>`))
    // Strings, all three quote styles, escapes respected.
    .replace(/(&quot;(?:[^&\\]|\\.|&(?!quot;))*&quot;|&#039;(?:[^&\\]|\\.|&(?!#039;))*&#039;|`(?:[^`\\]|\\.)*`)/g,
      m => hold(`<span class="tok-str">${m}</span>`))
    // Whatever entity is left is one character, never source: a lone ' is
    // &#039;, and the number rule below cut its "039" into a span, so the page
    // showed "&#039;" (Landlord's, 2026-11-13).
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, m => hold(m));

  // Every remaining rule must HOLD its output too, not write spans inline.
  //
  // Writing them inline meant each later rule ran over the markup the earlier
  // ones had just emitted: `<span class="tok-num">42</span>` contains the word
  // "class", "span" and a "(", so the keyword and call rules matched INSIDE the
  // attribute and produced visible `class="tok-num">42` in the output. Observed
  // exactly that on a real turn. Holding keeps every pass over source text only.
  t = t
    .replace(/\b\d+\.?\d*(?:e[+-]?\d+)?\b/gi, m => hold(`<span class="tok-num">${m}</span>`))
    .replace(KEYWORDS, m => hold(`<span class="tok-key">${m}</span>`))
    // A call is a name followed by "(" — cheap, and right often enough to help.
    .replace(/\b[a-zA-Z_]\w*(?=\()/g, m => hold(`<span class="tok-fn">${m}</span>`));

  return t.replace(/\u0000H(\d+)\u0000/g, (_, i) => held[Number(i)]);
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// localPath (a link to a file on this machine) lives in markdown-blocks.mjs, with the rest of the reading.

/**
 * Inline markup, applied to a single line of ALREADY-ESCAPED text.
 *
 * Order matters: code spans are extracted first and restored last, so `**` or
 * `_` inside `like_this` is left alone rather than turned into emphasis.
 */
export function renderInline(escaped) {
  const spans = [];
  let t = escaped.replace(/`([^`\n]+)`/g, (_, c) => {
    spans.push(`<code>${c}</code>`);
    return `\u0000SPAN${spans.length - 1}\u0000`;
  });

  // CommonMark backslash escapes: "\_" is a literal "_" and "\\" a literal "\",
  // held aside so an escaped "*" cannot open emphasis. ChatGPT Web's answers
  // reach Golaam through an HTML-to-Markdown converter that escapes every such
  // character, so without this a path showed as web-ui\\list-research.mjs.
  // Code spans were extracted above and keep their backslashes, as in CommonMark.
  // escapeHtml() has run, so the escaped character may be an entity.
  const literals = [];
  const hrefs = [];
  t = t.replace(/\\(&amp;|&lt;|&gt;|&quot;|&#039;|[!-\/:-@\[-`{-~])/g, (_, c) => {
    literals.push(c);
    return `\u0000LIT${literals.length - 1}\u0000`;
  });

  // Pictures: ![words](path). Film R (2026-11-27): Golaam's answer "your four pictures here" drew "!"
  // and a path. A picture on this computer becomes an <img> with its path and no address: the page
  // asks Golaam's server for it (transcript.mjs fillPictures), which serves only Golaam's folders. A
  // picture on the web is never loaded (it would tell that site you read this): its words link to it.
  // The destination gets its backslashes back (C:\Users\me\.golaam-next arrived with "\." unescaped).
  const asWritten = s => s.replace(/\u0000LIT(\d+)\u0000/g, (_, i) => `\\${literals[Number(i)]}`);
  const asRead = s => s.replace(/\u0000LIT(\d+)\u0000/g, (_, i) => literals[Number(i)]);
  t = t.replace(/!\[([^\]\n]*)\]\((?:&lt;([^\n]*?)&gt;|([^)\s]+))\)/g, (whole, alt, bracketed, bare) => {
    const url = asWritten(bracketed ?? bare);
    if (/^https?:\/\//i.test(url)) {
      hrefs.push(url.replace(/ /g, '%20'));
      return `<a href="\u0000HREF${hrefs.length - 1}\u0000" target="_blank" rel="noopener noreferrer">${alt || 'a picture'}</a>`;
    }
    const path = /\.(png|jpe?g|webp|gif)$/i.test(url) ? localPath(url, url) : null;
    if (!path) return whole;
    spans.push(`<img class="md-picture" data-path="${path}" alt="${asRead(alt)}">`);
    return `\u0000SPAN${spans.length - 1}\u0000`;
  });

  // Links: [text](url), and [text](<url>) — CommonMark's form for a
  // destination with spaces, and the one ChatGPT writes around file paths.
  // escapeHtml() has run, so those angle brackets arrive as &lt; and &gt;.
  // The href is restricted to http(s) and mailto — a model-authored
  // `javascript:` URL would otherwise become a live XSS vector the moment
  // someone clicked it.
  t = t.replace(/\[([^\]\n]+)\]\((?:&lt;([^\n]*?)&gt;|([^)\s]+))\)/g, (whole, label, bracketed, bare) => {
    const url = bracketed ?? bare;
    if (/^(https?:\/\/|mailto:)/i.test(url)) {
      // The address set aside until the end, so no emphasis rule below reaches inside it.
      hrefs.push(url.replace(/ /g, '%20'));
      return `<a href="\u0000HREF${hrefs.length - 1}\u0000" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
    // A file on this machine, which a page cannot open: show where it is. Taken
    // from the destination, not the label — the label has been through
    // backslash unescaping, and C:\Users\me\.golaam arrived as C:\Users\me.golaam.
    const path = localPath(url, label);
    if (!path) return whole;
    spans.push(`<code>${path}</code>`);
    return `\u0000SPAN${spans.length - 1}\u0000`;
  });

  t = t.replace(/\*\*([^*\n]+)\*\*/g, (_, c) => `<strong>${c}</strong>`);
  // Italic requires the asterisks to hug their content, matching CommonMark's
  // flanking rule. A looser pattern turned "2 * 3 * 4" into "2 <em> 3 </em> 4",
  // and multiplication appears in chat far more often than emphasis-with-spaces.
  t = t.replace(/(^|[^*\w])\*(\S[^*\n]*?\S|\S)\*(?!\*)/g, (_, pre, c) => `${pre}<em>${c}</em>`);
  // Italic with underscores too (Golaam's own reports write their first lines so),
  // only at a word's edge: snake_case and a_b_c are words, not emphasis.
  t = t.replace(/(^|[^\w_])_(\S[^_\n]*?\S|\S)_(?![\w_])/g, (_, pre, c) => `${pre}<em>${c}</em>`);
  t = t.replace(/(^|[^~])~~([^~\n]+)~~/g, (_, pre, c) => `${pre}<del>${c}</del>`);
  t = t.replace(/\u0000HREF(\d+)\u0000/g, (_, i) => hrefs[Number(i)]);
  t = t.replace(/\u0000LIT(\d+)\u0000/g, (_, i) => literals[Number(i)]);

  return t.replace(/\u0000SPAN(\d+)\u0000/g, (_, i) => spans[Number(i)]);
}

/**
 * Block-level markdown: headings, lists, quotes, rules, tables, fences.
 *
 * The previous version handled only fences and inline spans, so every reply
 * collapsed into undifferentiated paragraphs — a numbered list read as one
 * run-on block and headings appeared as literal `##`. Models lean on structure
 * heavily, so its absence was the single biggest thing making replies hard to
 * scan.
 *
 * Deliberately a small hand-rolled parser rather than a library: this server
 * ships zero dependencies by design, and the subset models actually emit is
 * narrow.
 */
const WRAP_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M3 12h15a3 3 0 0 1 0 6h-4"/><path d="M16 16l-2 2 2 2"/></svg>';

export function renderMarkdown(text) {
  // The blocks are read once (markdown-blocks.mjs), for the page and for the
  // documents alike; here they are drawn as HTML, each escaped first.
  const { blocks, fences } = markdownBlocks(text);
  const fenced = fences.map(({ lang, body }) => {
    const cls = lang ? ` class="lang-${escapeHtml(lang)}"` : '';
    // One header (board 15): the language, a wrap switch, and Copy, always there.
    const head = `<div class="code-head"><span class="code-lang">${lang ? escapeHtml(lang) : 'code'}</span>` +
      `<button class="code-wrap" type="button" title="Wrap long lines" aria-label="Wrap long lines" aria-pressed="false">${WRAP_ICON}</button>` +
      '<button class="code-copy" type="button" title="Copy">Copy</button></div>';
    // Highlight AFTER escaping, never before: highlightCode() only inserts
    // <span class="tok-*"> around already-escaped text, so it cannot
    // reintroduce markup. Reversing the order would hand it raw source.
    return `<div class="code-block">${head}<pre><code${cls}>${highlightCode(escapeHtml(body))}</code></pre></div>`;
  });
  const inline = raw => renderInline(escapeHtml(raw));
  const out = blocks.map(b => {
    if (b.type === 'para') return `<p>${renderInline(b.lines.map(escapeHtml).join('<br>'))}</p>`;
    if (b.type === 'list') {
      const tag = b.ordered ? 'ol' : 'ul';
      return `<${tag}>${b.items.map(i => `<li>${inline(i)}</li>`).join('')}</${tag}>`;
    }
    if (b.type === 'heading') {
      // Capped at h4: an h1 inside a chat bubble competes with the page itself.
      const level = Math.min(b.level + 2, 4);
      return `<h${level}>${inline(b.text)}</h${level}>`;
    }
    if (b.type === 'quote') return `<blockquote>${inline(b.text)}</blockquote>`;
    if (b.type === 'hr') return '<hr>';
    if (b.type === 'fence') return `\u0000FENCE${b.index}\u0000`;
    // A table: alignment from the separator's colons; its own scroller, so a wide
    // table never makes the page scroll sideways (the rule every wide block follows).
    const at = i => (b.align[i] ? ` style="text-align:${b.align[i]}"` : '');
    const thead = `<thead><tr>${b.head.map((c, i) => `<th${at(i)}>${inline(c)}</th>`).join('')}</tr></thead>`;
    const tbody = b.rows.length ? `<tbody>${b.rows.map(r => `<tr>${r.map((c, i) => `<td${at(i)}>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody>` : '';
    return `<div class="table-wrap"><table>${thead}${tbody}</table></div>`;
  });
  // Placeholders survive the escaping unchanged; restored last, which is what
  // keeps fenced code from being read as Markdown (one inside a paragraph too).
  return out.join('').replace(/\u0000FENCE(\d+)\u0000/g, (_, i) => fenced[Number(i)] ?? '');
}

// ---------- formatting ----------

export function bytesFmt(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function summarizeToolInput(name, input) {
  if (!input || typeof input !== 'object') return '';
  if (name === 'Bash' || name === 'PowerShell') return input.command || '';
  if (name === 'Read') return input.file_path || '';
  if (name === 'Write') return input.file_path || '';
  if (name === 'Edit') return input.file_path || '';
  if (name === 'Glob') return input.pattern || '';
  if (name === 'Grep') return input.pattern || '';
  if (name === 'LS' || name === 'List') return input.path || '';
  try { return JSON.stringify(input); } catch { return ''; }
}

export function severity(percent) {
  if (typeof percent !== 'number') return '';
  if (percent >= 85) return 'hot';
  if (percent >= 60) return 'warn';
  return '';
}

export function formatUsd(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '$0.00';
  // Sub-cent totals are normal for a short session and would all read as
  // "$0.00" at two places, which looks like nothing was counted.
  return n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function formatTokens(n) {
  if (!n) return '0';
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function bucketValue(b) {
  if (b.unit === 'usd') {
    return typeof b.limit === 'number'
      ? `${formatUsd(b.used)} / ${formatUsd(b.limit)}`
      : formatUsd(b.used);
  }
  if (typeof b.used === 'number' && typeof b.limit === 'number') {
    return `${b.used.toLocaleString()} / ${b.limit.toLocaleString()}`;
  }
  if (typeof b.limit === 'number' && b.used === null) {
    return `${b.limit.toLocaleString()} ${b.unit === 'percent' ? '' : b.unit}`.trim();
  }
  return typeof b.percent === 'number' ? `${b.percent}%` : '—';
}

export function renderStateLabel(job) {
  if (job.state === 'done') return 'ready';
  if (job.state === 'failed') return 'failed';
  return 'rendering';
}

export function voiceLabel(v) {
  const person = v.name.split('-').slice(2).join('-')
    .replace(/MultilingualNeural$|Neural$/, '');
  const bits = [person];
  if (v.gender) bits.push(v.gender.toLowerCase());
  // Microsoft's own words for the voice. Bland for many non-US voices
  // ("Friendly, Positive"), genuinely useful for the rest — so it is shown
  // but never relied on. Hearing it is what actually settles the choice.
  const tags = (v.personalities ?? []).slice(0, 3).join(', ');
  if (tags) bits.push(tags.toLowerCase());
  // Four US voices ship in BOTH generations — Andrew, Ava, Brian and Emma —
  // so without this the list holds two rows reading "Andrew — male — warm,
  // confident, authentic" and no way to tell which is which. The multilingual
  // one is the better voice, and saying so is more use than a version tag.
  if (v.generation === 'multilingual') bits.push('newer, more natural');
  return bits.join(' — ');
}

export function secondsLabel(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds); const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60); const secs = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

/**
 * A title's runtime in minutes, from whatever text its metadata add-on sends:
 * Cinemeta writes "143 min"; others write "2h 23m", "2h", or a bare number.
 * Null when there is no number to read.
 */
export function runtimeMinutes(value) {
  const text = String(value ?? '').toLowerCase();
  const hours = /(\d+(?:\.\d+)?)\s*h/.exec(text);
  const minutes = /(\d+)\s*m/.exec(text);
  if (hours || minutes) {
    const total = (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
    return total > 0 ? total : null;
  }
  const bare = /^\s*(\d+)\s*$/.exec(text);
  return bare && Number(bare[1]) > 0 ? Number(bare[1]) : null;
}

/**
 * Is a source the wrong video? True when its real length is far from the
 * film's runtime: under half, or over 1.6 times, AND more than 15 minutes off.
 *
 * Add-ons match files to titles by name, and sometimes get it wrong: one gave
 * a 9h26m file as "Pirates of the Caribbean: The Curse of the Black Pearl",
 * which runs 2h23m. The bounds leave room for extended and director's cuts
 * (Aliens: 137 against 154 min), and the 15 minutes keeps a short film's
 * rounding from counting. Films only — an episode's listed runtime is a
 * typical length, and pilots and finales run far past it.
 */
export function wrongLength(durationSeconds, runtime) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || !(runtime > 0)) return false;
  const minutes = durationSeconds / 60;
  const ratio = minutes / runtime;
  return (ratio < 0.5 || ratio > 1.6) && Math.abs(minutes - runtime) > 15;
}

/**
 * How long ago a past chat was touched, for the history rows.
 *
 * Coarse on purpose: the list is scanned, not read. "3d" tells you which chat
 * you want as well as a timestamp would and takes a third of the width, and
 * the rows are already clipping long first prompts.
 *
 * `now` is a parameter so the test does not race the clock.
 */
export function chatAgeLabel(lastModified, now = Date.now()) {
  if (!Number.isFinite(lastModified) || lastModified <= 0) return '';
  const seconds = Math.floor((now - lastModified) / 1000);
  // A clock that disagrees with a file's mtime should not print "-4m".
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(lastModified).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * The folder a chat was held in, shortened to its last segment.
 *
 * The full path is what makes resuming correct, but it is not what tells them
 * apart in a 380px popover -- every path here shares a long prefix.
 */
export function chatFolderLabel(cwd) {
  if (typeof cwd !== 'string' || !cwd) return '';
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

// ---------- Play: labels, identities and storage keys ----------

export function addonCatalogueLabel(catalog) {
  return catalog.name || `${catalog.type}: ${catalog.id}`;
}

export function streamProviders(stream) {
  return (stream.providers?.length ? stream.providers : [stream.addon]).filter(addon => addon?.key);
}

/**
 * The one-line description of a source in the picker.
 *
 * `hiddenAddons` is a parameter rather than the module-level set it used to
 * read, which is what makes this testable — it is the seam where a 4K source
 * was once labelled SD, so it is worth being able to assert on directly.
 */
export function sourceOptionLabel(stream, hiddenAddons = new Set()) {
  // These numbers come from streamQuality() in server.js, which returns
  // 5=2160p/4K, 4=1080p, 3=720p, 1=480p and below, 0=unknown. It never
  // returns 2, so the old `=== 2 ? '4K'` branch was unreachable and every 4K
  // source fell through to the SD label — the best source in the list
  // advertising itself as the worst. Keep this table in step with that
  // function; it is the only place the scale is turned back into words.
  const QUALITY_LABELS = { 5: '4K', 4: '1080p', 3: '720p', 1: 'SD' };
  const quality = QUALITY_LABELS[stream.quality] || '';
  // Playability describes whether it can play here; sourceKind what it is.
  // The first answer wins, because "Resolver" is more useful to read than the
  // transport behind a source that cannot play at all.
  const PLAYABILITY_KINDS = {
    p2p: 'P2P', notWebReady: 'Resolver', incompatible: 'Incompatible', unavailable: 'Unavailable',
  };
  const SOURCE_KINDS = { hls: 'HLS', youtube: 'YouTube', external: 'External' };
  const kind = PLAYABILITY_KINDS[stream.playability] || SOURCE_KINDS[stream.sourceKind] || 'Direct';
  const providers = streamProviders(stream).filter(provider => !hiddenAddons.has(provider.key));
  return `[${kind}] ${stream.name || kind}${quality ? ` · ${quality}` : ''} · ${providers.map(provider => provider.manifest?.name || 'Addon').join(', ')}`;
}

export function subtitleOptionLabel(subtitle) {
  const release = String(subtitle.id || '').split('|').pop();
  const detail = release && release !== subtitle.id ? ` · ${release.slice(0, 72)}` : '';
  return `${subtitle.lang || 'Unknown'}${subtitle.addon?.manifest?.name ? ` · ${subtitle.addon.manifest.name}` : ''}${detail}`;
}

export function streamProxyHeaders(stream) {
  const hints = stream.behaviorHints || {};
  const proxy = stream.proxyHeaders || hints.proxyHeaders;
  const request = proxy?.request && typeof proxy.request === 'object' ? proxy.request
    : (proxy && typeof proxy === 'object' ? proxy : null);
  const headers = request
    || (stream.headers && typeof stream.headers === 'object' ? stream.headers : null)
    || (hints.headers && typeof hints.headers === 'object' ? hints.headers : {});
  return Object.fromEntries(Object.entries(headers)
    .filter(([name, value]) => typeof name === 'string' && typeof value === 'string')
    .map(([name, value]) => [name, value.slice(0, 2048)]));
}

// Query parameters that change on every request for the same file: signatures,
// one-time tokens and expiry times. PenguPlay signs each URL afresh (psig=), so
// keyed by the whole URL a source was never recognised again and Play's memory
// of which sources work never helped.
const VOLATILE_PARAM = /^(psig|sig|signature|token|auth|expires|expiry|exp|md5|hmac|hdnts|hdnea|policy|key-pair-id|verify|nonce|ts|x-amz-.+)$/i;

/** The same file's URL on every request: its volatile parameters left out. A URL without any is returned exactly as it was. */
export function stableSourceUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return url; }
  const volatile = [...parsed.searchParams.keys()].filter(name => VOLATILE_PARAM.test(name));
  if (!volatile.length) return url;
  for (const name of volatile) parsed.searchParams.delete(name);
  parsed.hash = '';
  return parsed.toString();
}

export function sourceReliabilityKey(stream) {
  if (stream?.url) return stableSourceUrl(stream.url);
  return stream?.ytId || (stream?.externalUrl && stableSourceUrl(stream.externalUrl)) || stream?.infoHash || stream?.name || 'unknown';
}

export function playerProgressKey(context) {
  // Progress must not bleed between different cuts/versions of the same title.
  const version = context?.sourceVersion || context?.version || context?.episode || context?.season || 'default';
  return context?.type && context?.id ? `golaam-play-progress:${context.type}:${context.id}:${version}` : null;
}

export function playerSubtitleKey(context) {
  return context?.type && context?.id ? `golaam-play-subtitles:${context.type}:${context.id}` : null;
}

export function playerPreferenceKey(context) {
  return context?.type && context?.id ? `golaam-play-preferences:${context.type}:${context.id}` : null;
}

export function directAudioLanguages(stream) {
  const raw = [
    ...(Array.isArray(stream.audioTracks) ? stream.audioTracks : []),
    ...(Array.isArray(stream.audioLanguages) ? stream.audioLanguages : []),
    ...(Array.isArray(stream.languages) ? stream.languages : []),
  ];
  return [...new Set(raw.map(track => {
    if (typeof track === 'string') return track.trim();
    if (track && typeof track === 'object') return String(track.language || track.lang || track.name || '').trim();
    return '';
  }).filter(Boolean))];
}

/**
 * The model part of the line under an answer: the model, "· fallback" when a
 * fallback answered, "· <name> key" when not the provider's first key did
 * (board "Several keys, compared", B1: "· work key").
 */
export function answerModelLine({ model, backup, key } = {}) {
  if (!model) return model;
  const named = typeof key === 'string' && key.trim() ? (/\bkey\b/i.test(key) ? key.trim() : `${key.trim()} key`) : '';
  return [model, backup ? 'fallback' : '', named].filter(Boolean).join(' · ');
}
