// Settings → Browser's words (board 19).
import { describe, expect, test } from 'bun:test';
import { browserIntro, browserState, cleanNow, signedInWhen, signInAgainHtml } from './browser-settings.mjs';

// Decision 0002: in the Golaam app, Golaam's browser is the app's own, not the installed Edge.
describe('Settings → Browser in the app', () => {
  test('the intro says the browser is the app\'s; elsewhere the page keeps its own words', () => {
    expect(browserIntro({ app: true })).toBe('Golaam’s own browser, for reading pages and doing things on sites. It is the Golaam app’s own browser, apart from your everyday one. ChatGPT Web answers through it too.');
    expect(browserIntro({ app: false, name: 'Microsoft Edge' })).toBeNull();
    expect(browserIntro({})).toBeNull();
  });
});

describe('Settings → Browser', () => {
  test('when a site was signed in to, as the board writes it', () => {
    const now = new Date(2026, 8, 24, 15).getTime();
    expect(signedInWhen(now - 60_000, now)).toBe('today');
    expect(signedInWhen(now - 86_400_000, now)).toBe('yesterday');
    expect(signedInWhen(now - 3 * 86_400_000, now)).toBe('3 days ago');
    expect(signedInWhen(new Date(2026, 8, 12).getTime(), now)).toBe('Sep 12');
  });
  test('what the browser is doing', () => {
    expect(browserState({ running: false })).toBe('Not running · starts when Golaam browses');
    expect(browserState({ running: true, inControl: true })).toBe('On your screen · you’re in control');
    expect(browserState({ running: true, idleMinutes: 30 })).toBe('Running, off-screen · closes after 30 idle minutes');
  });
  test('inside Golaam (board 22)', () => {
    expect(browserState({ running: false, mode: 'inside' })).toBe('Not running · starts when Golaam browses');
    expect(browserState({ running: true, inControl: true, mode: 'inside' })).toBe('Inside Golaam · you’re in control');
    expect(browserState({ running: true, idleMinutes: 30, mode: 'inside' })).toBe('Running inside Golaam · no window · closes when neither Golaam nor ChatGPT Web has used it for 30 minutes');
  });
});

describe('Settings → Browser: extensions and your account (board 19)', () => {
  test('today on this machine: signed in, eight extensions, clean from the next start', () => {
    expect(cleanNow({ running: true, clean: true, now: { startedClean: false, signedIn: true, extensions: 8 } }))
      .toBe('Now: signed in to a browser account · 8 extensions on · clean from its next start');
  });
  test('once started clean on a fresh profile', () => {
    expect(cleanNow({ running: true, clean: true, now: { startedClean: true, signedIn: false, extensions: 0 } }))
      .toBe('Now: not signed in to any browser account · no extensions');
  });
  test('not running, still signed in: the next start moves to a fresh profile', () => {
    expect(cleanNow({ running: false, clean: true, now: { startedClean: false, signedIn: true, extensions: 8 } }))
      .toBe('Now: signed in to a browser account · no extensions · its next start is on a fresh profile, your sign-ins carried');
  });
  test('the browser’s own chosen', () => {
    expect(cleanNow({ running: true, clean: false, now: { startedClean: false, signedIn: true, extensions: 1 } }))
      .toBe('Now: signed in to a browser account · 1 extension on');
  });
});

// Board "App browser panel" 5: in the app, the sites signed in to before it came, to sign in to again.
describe('sign in again, in the app', () => {
  test('nothing to sign in to again: no card at all', () => {
    expect(signInAgainHtml([])).toBe('');
  });
  test('the card as the board writes it: each site with Sign in; ChatGPT says what it is for', () => {
    const html = signInAgainHtml(['github.com', 'chatgpt.com']);
    expect(html).toContain('Sign in again');
    expect(html).toContain('Golaam’s browser now lives in the app. Your sign-ins came over from the browser Golaam used before; these did not. Sign in to them once here.');
    expect(html).toContain('data-sign-in-again="github.com"');
    expect(html).toContain('chatgpt.com</span><span class="browser-site-also"> · ChatGPT Web answers through it</span>');
  });
  test('the one being signed in to says so, in place of its button', () => {
    const html = signInAgainHtml(['github.com', 'mail.example.com'], 'github.com');
    expect(html).toContain('Signing in, on the right');
    expect(html).not.toContain('data-sign-in-again="github.com"');
    expect(html).toContain('data-sign-in-again="mail.example.com"');
  });
  test('a site\'s name is text, never markup', () => {
    expect(signInAgainHtml(['<img src=x onerror=alert(1)>.com'])).not.toContain('<img src=x');
  });
});
