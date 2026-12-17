// The page's key (the token every /api request needs), and links that open
// without it (security L2; the server's side: routes/open-codes.mjs).
//
// An opener gives the page ?code=, used once: swapped here for the key. An
// address with ?token= still works (a screen's printed line, a test). Either
// is taken out of the address bar at once, so it does not linger in history
// or a screenshot; the key is kept in sessionStorage, so a reload still works.

const KEPT = 'golaamWebToken';

/**
 * The key for this page: from ?token=, from ?code= (asked of Golaam once), or
 * kept from before. `replace` takes the address without them (history.replaceState).
 */
export async function pageToken({ href, storage, replace, fetchImpl = fetch }) {
  const url = new URL(href);
  const fromUrl = url.searchParams.get('token');
  const code = url.searchParams.get('code');
  if (fromUrl !== null || code !== null) {
    // Strip ONLY these. Rebuilding the address from pathname and hash alone once
    // threw away every other parameter with them, ?playerDebug=1 included.
    url.searchParams.delete('token');
    url.searchParams.delete('code');
    replace(url.pathname + url.search + url.hash);
  }
  if (fromUrl) {
    storage.setItem(KEPT, fromUrl);
    return fromUrl;
  }
  if (code) {
    try {
      const res = await fetchImpl('/api/open-code/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const token = res.ok ? (await res.json())?.token : '';
      if (typeof token === 'string' && token) {
        storage.setItem(KEPT, token);
        return token;
      }
    } catch { /* Golaam not answering: what was kept, if anything */ }
  }
  return storage.getItem(KEPT) ?? '';
}

/**
 * An address of Golaam's to open outside this page (a new tab; in the app, the
 * user's own browser) without the key: a link code that opens only it, for a
 * minute. Null when Golaam would not make one.
 */
export async function oneTimeAddress(address, token, fetchImpl = fetch) {
  try {
    const res = await fetchImpl('/api/open-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Golaam-Token': token },
      body: JSON.stringify({ to: address }),
    });
    const code = res.ok ? (await res.json())?.code : '';
    if (typeof code !== 'string' || !code) return null;
    return `${address}${address.includes('?') ? '&' : '?'}once=${encodeURIComponent(code)}`;
  } catch {
    return null;
  }
}
