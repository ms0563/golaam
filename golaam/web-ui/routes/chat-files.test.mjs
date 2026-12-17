import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ATTACH_LEAD, createChatFilesRoutes, filesOf } from './chat-files.mjs';
import { canOpen, openOnComputer } from './open-on-computer.mjs';

// Board "Batch 2, drawn", E (E1a): every file this chat read, was given or changed, newest first;
// files from before a tidy-up marked "summary only".
const dir = path.join(os.tmpdir(), 'gn-chat-files-proj');
const home = path.join(os.tmpdir(), 'gn-chat-files-home');
const at = p => path.join(dir, p);
let n = 0;
const user = (parts, t) => ({ info: { id: `msg_u${++n}`, role: 'user', time: { created: t } }, parts });
const answer = (parts, t) => ({ info: { id: `msg_a${++n}`, role: 'assistant', time: { created: t } }, parts });
const tool = (name, input, metadata = {}, output = '', status = 'completed') => ({ type: 'tool', tool: name, state: { status, input, metadata, output } });

const chat = [
  user([{ type: 'text', text: `${ATTACH_LEAD}\n${path.join(home, 'attachments', 'assignment.pdf')}\n\nPlease look` }], 1000),
  answer([tool('read', { filePath: path.join(home, 'attachments', 'assignment.pdf') }, {}, '<path>…</path>\n<content>\n1: text\n</content>'), tool('read', { filePath: at('old/draft.md') })], 1100),
  user([{ type: 'compaction', auto: true }], 2000),
  answer([{ type: 'text', text: 'A summary.' }], 2100),
  user([{ type: 'text', text: 'Go on' }, { type: 'file', mime: 'text/plain', filename: 'plan.md', url: pathToFileURL(at('notes/plan.md')).href }, { type: 'file', mime: 'image/png', filename: 'pasted.png', url: 'data:image/png;base64,AAAA' }], 3000),
  answer([
    tool('read', { filePath: at('package.json') }),
    tool('edit', { filePath: at('src/app.ts') }, { filediff: { file: at('src/app.ts'), additions: 10, deletions: 3 } }),
    tool('edit', { filePath: at('src/app.ts') }, { filediff: { file: at('src/app.ts'), additions: 2, deletions: 0 } }),
    tool('read', { filePath: at('src/app.ts') }),
    tool('write', { filePath: at('src/new.ts'), content: 'a\nb\nc' }, { filepath: at('src/new.ts'), exists: false }),
    tool('apply_patch', {}, { files: [{ filePath: at('lib/x.ts'), type: 'update', additions: 4, deletions: 1 }, { filePath: at('lib/gone.ts'), type: 'delete', additions: 0, deletions: 9 }] }),
    tool('read', { filePath: at('never.md') }, {}, '', 'error'),
  ], 3100),
];

describe('the files in this chat', () => {
  const files = filesOf(chat, { directory: dir, home });
  const row = shown => files.find(f => f.shown === shown);

  test('read, given or changed; a file read again after a change stays "changed", its +/- summed', () => {
    expect(row('src/app.ts')).toMatchObject({ how: 'changed', additions: 12, deletions: 3, old: false });
    expect(row('package.json')).toMatchObject({ how: 'read', old: false });
    expect(row('notes/plan.md')).toMatchObject({ how: 'given', path: at('notes/plan.md') });
    expect(row('src/new.ts')).toMatchObject({ how: 'changed', additions: 3, note: 'new' });
    expect(row('lib/x.ts')).toMatchObject({ how: 'changed', additions: 4, deletions: 1 });
    expect(row('lib/gone.ts')).toMatchObject({ how: 'changed', note: 'deleted' });
    expect(files.some(f => f.shown === 'never.md')).toBe(false);
  });
  test('given on the page (its attachments) or in the terminal; a pasted picture has no file to open', () => {
    expect(row('~/attachments/assignment.pdf')).toMatchObject({ how: 'given', note: 'as text', old: true });
    expect(row('pasted.png')).toMatchObject({ how: 'given', path: null, canOpen: false });
  });
  test("a file a Golaam tool made (metadata.made: FillPdfForm's filled copy, board 5.2): new, and it can be opened", () => {
    const made = filesOf([answer([tool('FillPdfForm', { action: 'fill', file: 'form.pdf' }, { detail: 'filled', made: [at('form (filled).pdf')] })], 4000)], { directory: dir, home });
    expect(made).toEqual([expect.objectContaining({ path: at('form (filled).pdf'), shown: 'form (filled).pdf', how: 'changed', note: 'new', canOpen: true })]);
  });
  // Step 8 (U8): a made document's Open it goes through this list, on every road.
  test("a document MakeDocument made: on the list from its metadata, or from its answer when a step has none (Claude on the plan)", async () => {
    const { madeAnswer } = await import('../public/sections/made-document.mjs');
    const output = madeAnswer({ files: [at('price-list.pdf')], pages: 1, words: 64, characters: 297, missingChars: [] });
    const fromMetadata = filesOf([answer([tool('MakeDocument', { file: at('price-list.md') }, { detail: 'Made price-list.pdf', made: [at('price-list.pdf')] }, output)], 4000)], { directory: dir, home });
    expect(fromMetadata).toEqual([expect.objectContaining({ path: at('price-list.pdf'), shown: 'price-list.pdf', how: 'changed', note: 'new', canOpen: true })]);
    const claude = filesOf([answer([tool('mcp__golaam__MakeDocument', { file: at('price-list.md') }, {}, output)], 4000)], { directory: dir, home });
    expect(claude).toEqual(fromMetadata);
    const form = filesOf([answer([tool('FillPdfForm', { action: 'fill', file: at('form.pdf') }, {}, `Filled a copy: ${at('form (filled).pdf')} · 1 page · 2 of 2 fields filled. The original was not changed.`)], 4000)], { directory: dir, home });
    expect(form.map(f => f.shown)).toEqual(['form (filled).pdf']);
    // A failed make: nothing on the list.
    expect(filesOf([answer([tool('MakeDocument', { file: at('x.md') }, {}, 'There is no x.md yet: write it first.')], 4000)], { directory: dir, home })).toEqual([]);
  });
  test('before the tidy-up: marked, the model has only a summary of it', () => {
    expect(row('old/draft.md')).toMatchObject({ how: 'read', old: true });
    expect(files.filter(f => f.old).map(f => f.shown).sort()).toEqual(['old/draft.md', '~/attachments/assignment.pdf']);
  });
  test('newest first; documents and media can be opened, programs only shown in their folder', () => {
    expect(files.at(-1).old).toBe(true);
    expect(files[0].at).toBeGreaterThanOrEqual(files.at(-1).at);
    expect(row('src/app.ts').canOpen).toBe(true);
    expect(canOpen('setup.ps1')).toBe(false);
    expect(canOpen('report.docx')).toBe(true);
  });

  // Break-it M2 (2026-10-30): Open handed a .py to the computer, where Python's own association RUNS it,
  // and an .svg (or an XML page) to the browser, where its script runs. Like .html: shown in their folder.
  test('a script, or a picture or page that can carry one, is only shown in its folder', async () => {
    for (const f of ['tool.py', 'TOOL.PY', 'logo.svg', 'page.xml']) expect([f, canOpen(f)]).toEqual([f, false]);
    for (const f of ['photo.png', 'notes.md', 'data.json', 'clip.mp4']) expect([f, canOpen(f)]).toEqual([f, true]);
    const ran = [];
    expect(await openOnComputer('C:/p/tool.py', {}, (cmd, args) => { ran.push([cmd, args]); return null; }, 'win32')).toEqual({ ok: false, error: 'Golaam opens documents, pictures and media, not programs. Use Show in folder.' });
    expect(ran).toEqual([]);
  });
});

describe('opening one: only a file this chat touched, never a program', () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-chat-files-'));
  afterAll(() => fs.rmSync(real, { recursive: true, force: true }));
  const note = path.join(real, 'note.md');
  const script = path.join(real, 'run.ps1');
  fs.writeFileSync(note, 'x');
  fs.writeFileSync(script, 'x');
  const messages = [answer([tool('read', { filePath: note }), tool('read', { filePath: script })], 10)];
  const engine = { request: async () => messages, sessionFor: () => 'ses_abcdefgh', openChats: () => [{ chatId: 'c1', cwd: real }] };
  const opened = [];
  const routes = createChatFilesRoutes({ engine, home, readJson: async req => req.body, open: async (abs, o) => (opened.push([abs, o.reveal]), { ok: true }) });
  const call = async (method, url, body) => {
    let status, out;
    const res = { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } };
    await routes.handle({ method, body }, res, new URL(`http://x${url}`));
    return { status, ...out };
  };

  test('the list for the page (chat=) and the terminal (session=)', async () => {
    expect((await call('GET', '/api/chat-files?chat=c1')).files.map(f => f.shown)).toEqual(['note.md', 'run.ps1']);
    expect((await call('GET', '/api/chat-files?session=ses_abcdefgh')).ok).toBe(true);
  });
  test('a file on the list opens; another path never reaches the computer', async () => {
    expect((await call('POST', '/api/chat-files/open', { chat: 'c1', path: note, action: 'open' })).ok).toBe(true);
    const outside = await call('POST', '/api/chat-files/open', { chat: 'c1', path: path.join(real, '..', 'secret.txt'), action: 'open' });
    expect(outside).toMatchObject({ ok: false, status: 400 });
    expect(opened).toEqual([[note, false]]);
  });
  test('a program is shown in its folder, never run', async () => {
    const run = [];
    expect(await openOnComputer(script, { reveal: false }, (c, a, done) => (run.push(a), done(), null), 'win32')).toMatchObject({ ok: false });
    expect(await openOnComputer(script, { reveal: true }, (c, a, done) => (run.push(a), done(), null), 'win32')).toEqual({ ok: true });
    expect(run).toEqual([[`/select,${script}`]]);
  });
});
