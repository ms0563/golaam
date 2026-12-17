// ─────────────────────────────────────────────────────────────────────────────
// Pictures written into an answer, filled in from Golaam's server
// ─────────────────────────────────────────────────────────────────────────────
// Film R (2026-11-27): Golaam answered "your four pictures here" with
// ![…](C:\…\locket.jpg) and the chat drew "!" and a path. The renderer
// (chat-format.mjs renderInline) turns a picture on this computer into
// <img class="md-picture" data-path="…"> with no address: it stays pure and
// never holds Golaam's key. Here each one is asked of /api/image, which serves
// only Golaam's folders (routes/files.mjs imageRoots), the same road a step's
// pictures take (transcript.mjs renderImages). A picture it will not serve shows
// as its path, as before. A click opens it full size by a one-time address.
// ─────────────────────────────────────────────────────────────────────────────

import { oneTimeAddress } from './page-token.mjs';

/** The address a picture is asked for by (the key in it: an <img> sends no headers). */
export function pictureSrc(path, token) {
  return `/api/image?path=${encodeURIComponent(path)}&token=${encodeURIComponent(token)}`;
}

/**
 * Fill every answer's pictures, wherever the page draws one (a chat, a bot's chat, Activity, a report,
 * /btw), as it is drawn: one watcher, so no screen that shows an answer can forget it.
 */
export function watchPictures(root, token) {
  fillPictures(root, token);
  new MutationObserver(() => fillPictures(root, token)).observe(root, { childList: true, subtree: true });
}

/** Fill every picture in `root` not filled yet. */
export function fillPictures(root, token, { open = oneTimeAddress } = {}) {
  for (const img of root?.querySelectorAll?.('img.md-picture[data-path]:not([src])') ?? []) {
    const path = img.dataset.path;
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      const code = document.createElement('code');
      code.textContent = path;
      img.replaceWith(code);
    }, { once: true });
    // Never img.src in a new tab: that carries Golaam's key (security L2).
    img.addEventListener('click', async () => {
      const address = await open(`/api/image?path=${encodeURIComponent(path)}`, token);
      if (address) window.open(address, '_blank', 'noopener');
    });
    img.src = pictureSrc(path, token);
  }
}
