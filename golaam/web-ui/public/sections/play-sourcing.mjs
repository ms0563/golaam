// ─────────────────────────────────────────────────────────────────────────────
// Which source Play plays, and which it tries next: pure, so every rule is a test
// ─────────────────────────────────────────────────────────────────────────────
// Play v2. The rules are the old player's lessons 4, 5, 6 and 19 (PROGRESS.md,
// 2026-11-19), written fresh:
//   - add-ons the viewer hid are left out entirely;
//   - "Recommended" plays sources a browser can play directly; "Browser and
//     links" adds YouTube and outside links; "Everything" adds peer-to-peer and
//     sources that need an add-on's resolver. When the first two find nothing
//     directly playable: links, then peer-to-peer, then the rest, never nothing;
//   - the best source is the one that has worked before: +4 for each time it
//     played, −10 for each failure, −5 more if it failed in the last hour;
//   - after a failure, the next one is the best untried direct source.
// ─────────────────────────────────────────────────────────────────────────────

import { streamProviders, wrongLength } from '../chat-format.mjs';

export const PREFERENCES = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'browser', label: 'Browser and links' },
  { value: 'all', label: 'Everything (peer-to-peer too)' },
];

const isDirect = stream => stream.playability === 'browser' && Boolean(stream.url);
const isLink = stream => stream.playability === 'external' || stream.sourceKind === 'youtube';
const isPeer = stream => stream.playability === 'p2p';

/**
 * The sources on offer for one title: those of shown add-ons, of the chosen
 * add-on when one is chosen, in the order the preference allows.
 */
export function sourceChoices(streams, { hidden = new Set(), preference = 'recommended', provider = '' } = {}) {
  const shown = (streams || []).filter(stream => streamProviders(stream).some(addon => !hidden.has(addon.key)));
  const filtered = shown.filter(stream => !provider || streamProviders(stream).some(addon => addon.key === provider && !hidden.has(addon.key)));
  const direct = filtered.filter(isDirect);
  const links = filtered.filter(isLink);
  const peers = filtered.filter(isPeer);
  let choices;
  if (preference === 'all') choices = filtered;
  else if (preference === 'browser') choices = [...direct, ...links];
  else choices = direct;
  // Nothing directly playable: a YouTube or outside link, then peer-to-peer
  // (asked first, in the player), then whatever is left, rather than nothing.
  if (!choices.length && preference !== 'all') {
    choices = links.length ? links : peers.length ? peers : filtered.filter(stream => !isDirect(stream) && !isLink(stream));
  }
  const providers = [...new Map(shown.flatMap(stream => streamProviders(stream).filter(addon => !hidden.has(addon.key)).map(addon => [addon.key, addon]))).values()];
  return { shown, filtered, choices, providers, allHidden: Boolean((streams || []).length) && !shown.length };
}

/** How well a source has done before. */
export function reliabilityScore(record, now = Date.now()) {
  if (!record || typeof record !== 'object') return 0;
  const recent = record.lastFailure && now - record.lastFailure < 3_600_000 ? 5 : 0;
  return (Number(record.ok) || 0) * 4 - (Number(record.fail) || 0) * 10 - recent;
}

/** The record after one more play (ok) or failure. */
export function noteResult(record, ok, now = Date.now()) {
  const next = { ...(record && typeof record === 'object' ? record : {}) };
  if (ok) next.ok = (Number(next.ok) || 0) + 1;
  else { next.fail = (Number(next.fail) || 0) + 1; next.lastFailure = now; }
  return next;
}

/** Highest score first; equal scores keep the add-ons' own order. */
function byScore(list, score) {
  return list.map((stream, index) => ({ stream, index, value: score(stream) }))
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .map(entry => entry.stream);
}

/** The source to start with: the best one not already failed (else the first). */
export function firstSource(choices, { failed = new Set(), score = () => 0 } = {}) {
  return byScore(choices.filter(stream => !failed.has(stream)), score)[0] ?? choices[0] ?? null;
}

/**
 * The source to try after one fails: the best untried direct source, looking
 * past the failed one first. Null when none is left.
 */
export function nextSource(choices, failedStream, { failed = new Set(), score = () => 0 } = {}) {
  const at = choices.indexOf(failedStream);
  const ordered = at < 0 ? choices : [...choices.slice(at + 1), ...choices.slice(0, at)];
  return byScore(ordered.filter(stream => isDirect(stream) && !failed.has(stream) && stream !== failedStream), score)[0] ?? null;
}

/** "Source 2 of 5 failed. Trying the next one…": where in the list Play is (lesson 4). */
export function failureNote(choices, failed) {
  const direct = choices.filter(isDirect);
  if (direct.length < 2) return 'This source failed. Trying the next one…';
  const tried = direct.filter(stream => failed.has(stream)).length;
  return `Source ${tried} of ${direct.length} failed. Trying the next one…`;
}

/**
 * Is the source playing the right film? (lesson 6). Films only: an episode's
 * listed length is typical, and pilots and finales run long.
 *   'ok'    — the lengths agree, or nothing to compare;
 *   'skip'  — wrong, Play chose it, and another is left: move on and say why;
 *   'warn'  — wrong, but the viewer chose it or it is the last: play, and say so.
 */
export function lengthVerdict({ duration, runtime, type, pickedByViewer, othersLeft }) {
  if (type !== 'movie' || !wrongLength(duration, runtime)) return 'ok';
  return !pickedByViewer && othersLeft ? 'skip' : 'warn';
}

/** A short name for a source, as the Source card and the player say it. */
export function sourceName(stream) {
  const QUALITY = { 5: '4K', 4: '1080p', 3: '720p', 1: 'SD' };
  const kind = stream?.playability === 'p2p' ? 'Peer-to-peer'
    : stream?.sourceKind === 'hls' ? 'Stream'
      : stream?.sourceKind === 'youtube' ? 'YouTube'
        : stream?.playability === 'external' ? 'Link'
          : stream?.playability === 'browser' ? 'Direct' : 'Needs a resolver';
  const providers = streamProviders(stream || {}).map(addon => addon.manifest?.name).filter(Boolean);
  const name = String(stream?.name || '').split('\n')[0].trim();
  return [name || providers[0] || 'Source', kind, QUALITY[stream?.quality]].filter(Boolean).join(' · ');
}
