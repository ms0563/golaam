import { describe, expect, test } from 'bun:test';
import { fillPictures, pictureSrc } from './md-pictures.mjs';

// Pictures written into an answer (film R, 2026-11-27): each asked of Golaam's server, which serves only
// its own folders; one it will not serve shows as its path. Stand-ins for the page's elements.
function picture(path, filled = false) {
  const img = { dataset: { path }, src: filled ? 'already' : '', handlers: {}, replaced: null };
  img.addEventListener = (kind, fn) => { img.handlers[kind] = fn; };
  img.replaceWith = node => { img.replaced = node; };
  return img;
}

describe("an answer's pictures", () => {
  test('asked of /api/image with the key, by their path; one filled already is left alone', () => {
    const one = picture(String.raw`C:\h\studio\work\ballery\locket.jpg`);
    const root = { querySelectorAll: sel => (expect(sel).toBe('img.md-picture[data-path]:not([src])'), [one]) };
    fillPictures(root, 'k&y');
    expect(one.src).toBe(pictureSrc(one.dataset.path, 'k&y'));
    expect(one.src).toBe('/api/image?path=C%3A%5Ch%5Cstudio%5Cwork%5Cballery%5Clocket.jpg&token=k%26y');
    expect(one.loading).toBe('lazy');
  });

  test('a picture the server will not give shows its path, as before', () => {
    const one = picture('/Users/me/notes/a.png');
    const created = [];
    globalThis.document = { createElement: tag => { const el = { tag, textContent: '' }; created.push(el); return el; } };
    try {
      fillPictures({ querySelectorAll: () => [one] }, 'k');
      one.handlers.error();
      expect(one.replaced).toEqual({ tag: 'code', textContent: '/Users/me/notes/a.png' });
    } finally {
      delete globalThis.document;
    }
  });

  test('no root, or one without pictures, is nothing to do', () => {
    expect(() => fillPictures(null, 'k')).not.toThrow();
    expect(() => fillPictures({ querySelectorAll: () => [] }, 'k')).not.toThrow();
  });
});
