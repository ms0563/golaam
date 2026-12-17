// Board "The chat places" (C1a, C2a, C3a): what each place says it is.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { PLACES_WORDS, freshChatHtml, noModelHtml, pinnedDeskHtml } from './chat-places.mjs';

const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

describe('a fresh chat', () => {
  test('Golaam for everything, coding named first; the memory said once', () => {
    const text = plain(freshChatHtml());
    expect(text).toContain('What can Golaam do for you?');
    expect(text).toContain('Ask anything. Golaam can write and fix code and build apps, search and read the web, use its own browser, read and draft your mail, research, and make documents and pictures. It asks before anything is sent, paid or deleted.');
    // Which chat is for what (board "Which chat when", 2026-11-06), each name in bold.
    expect(text).toContain("New chat : a room for one piece of work · Golaam's chat (top of Past chats): where Golaam tells you things · Off the record : keeps nothing");
    expect(freshChatHtml()).toContain('<b>New chat</b>: a room for one piece of work');
    expect(text).not.toContain('What do you want to build?');
  });

  test('the page opens with the same words chat.js draws (one source)', () => {
    const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const empty = /<main id="messages"[^>]*>([\s\S]*?)<\/main>/.exec(index)[1];
    expect(plain(empty)).toBe(plain(freshChatHtml()));
    const chat = readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
    expect(chat).not.toContain('What do you want to build?');
  });
});

// Board "First run, nothing connected" (R1a, R2a, R3 as the user said: no ChatGPT Web named; Ollama, and
// that Settings has every way). Found by the fresh-install test: "Ask anything", then a red engine error.
describe('first run, nothing connected yet', () => {
  // First-setup board v2, C4 A: the card moves ABOVE the welcome text (under it, at 1280×800, it sat behind the
  // message box), its words stay, and its button opens the setup (one door; Settings › Accounts & models with the
  // setup's switch off).
  test('the welcome says to connect a model first, above the welcome, through the one door (the setup)', () => {
    const html = freshChatHtml({ connected: false });
    const text = plain(html);
    expect(text).toContain('What can Golaam do for you?');
    expect(text).toContain('First, connect a model');
    expect(text).toContain('Golaam needs one AI model to answer you.');
    expect(text).toContain('Sign in to an AI you already use, add a key, or run one free on this computer with Ollama. Every way is in Settings › Accounts & models.');
    expect(html).toContain('<button type="button" class="btn primary" data-open-setup>Connect a model</button>');
    expect(html).not.toContain('data-open-settings');
    expect(html.indexOf('empty-connect')).toBeLessThan(html.indexOf('What can Golaam do for you?'));
    expect(text).not.toContain('ChatGPT Web');
    expect(freshChatHtml()).not.toContain('First, connect a model');
    expect(freshChatHtml({ connected: true })).toBe(freshChatHtml());
  });

  test('a message sent anyway: plain words, kept in the box, the same door', () => {
    const html = noModelHtml();
    expect(plain(html)).toBe('No model is connected yet, so nothing can answer. Connect one, then send it again: your message is still in the box. Connect a model');
    expect(html).toContain('data-open-setup');
  });
});

describe('Past chats: Golaam’s chat pinned on top', () => {
  test('its name and what it is; your chats under it', () => {
    const text = plain(pinnedDeskHtml());
    expect(text).toContain("Golaam's chat");
    expect(text).toContain('one chat that never starts over · where Golaam tells you things');
    expect(text).toContain('Your chats');
    expect(pinnedDeskHtml()).toContain('data-desk');
  });
});

test('the Bots page says who shares your memory', () => {
  expect(PLACES_WORDS.botsMemory).toBe('Golaam shares your memory with your chats; each bot you add has its own.');
  const bots = readFileSync(new URL('./bots.mjs', import.meta.url), 'utf8');
  expect(bots).toContain('PLACES_WORDS.botsMemory');
});
