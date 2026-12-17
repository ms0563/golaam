// A tool step, opened, as what it is (board 15; tool-views.mjs): the parts that need no page.
// Drawing the views is covered by the page probe.
import { describe, expect, test } from 'bun:test';
import { describeStep, fileList, homeToTilde, lineCounts, someLines, splitPath, toolKind } from './tool-views.mjs';

describe('which view a step opens as', () => {
  test('commands, edits, new files, reads and searches have one; anything else stays raw', () => {
    expect(toolKind('Bash')).toBe('command');
    expect(toolKind('PowerShell')).toBe('command');
    expect(toolKind('Edit')).toBe('edit');
    expect(toolKind('MultiEdit')).toBe('edit');
    expect(toolKind('Write')).toBe('write');
    expect(toolKind('Read')).toBe('read');
    expect(toolKind('Glob')).toBe('files');
    expect(toolKind('Grep')).toBe('files');
    for (const name of ['WebSearch', 'Browser', 'MakePicture', 'Memory', 'mcp__x__y']) expect(toolKind(name)).toBeNull();
  });
});

describe('paths', () => {
  test('a home folder is shortened to ~ on Windows, macOS and Linux, and only at the start', () => {
    expect(homeToTilde('C:\\Users\\ada\\shop\\src\\a.ts')).toBe('~\\shop\\src\\a.ts');
    expect(homeToTilde('c:/Users/ada/shop')).toBe('~/shop');
    expect(homeToTilde('/Users/kazi/shop/a.ts')).toBe('~/shop/a.ts');
    expect(homeToTilde('/home/noor')).toBe('~');
    expect(homeToTilde('src/cart/discount.ts')).toBe('src/cart/discount.ts');
    expect(homeToTilde('D:\\Users\\x')).toBe('~');
    expect(homeToTilde('/srv/home/user/x')).toBe('/srv/home/user/x');
  });
  test("a file's name and its folder", () => {
    expect(splitPath('src/cart/discount.ts')).toEqual({ name: 'discount.ts', dir: 'src/cart' });
    expect(splitPath('C:\\Users\\ada\\shop\\a.ts')).toEqual({ name: 'a.ts', dir: '~\\shop' });
    expect(splitPath('package.json')).toEqual({ name: 'package.json', dir: '' });
  });
});

describe('what changed, in lines', () => {
  test('an Edit counts old lines as removed and new lines as added', () => {
    expect(lineCounts('Edit', { old_string: '  return a', new_string: '  return b' })).toEqual({ added: 1, removed: 1 });
    expect(lineCounts('Edit', { old_string: 'a\nb\n', new_string: 'a\nb\nc\n' })).toEqual({ added: 3, removed: 2 });
    expect(lineCounts('Edit', { old_string: 'x', new_string: '' })).toEqual({ added: 0, removed: 1 });
  });
  test('a MultiEdit adds up its edits; a Write is all added', () => {
    expect(lineCounts('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b\nc' }, { old_string: 'd', new_string: 'e' }] })).toEqual({ added: 3, removed: 2 });
    expect(lineCounts('Write', { content: 'one\ntwo\nthree\n' })).toEqual({ added: 3, removed: 0 });
    expect(lineCounts('Write', null)).toEqual({ added: 0, removed: 0 });
  });
});

describe('long output', () => {
  const text = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n');
  test("a command shows its last lines, a file its first, and says how many are left out", () => {
    const end = someLines(text, 3, 'end');
    expect(end).toEqual({ shown: 'line 18\nline 19\nline 20', hidden: 17, total: 20 });
    expect(someLines(text, 2, 'start').shown).toBe('line 1\nline 2');
  });
  test('short output is shown whole, a trailing newline making no extra line', () => {
    expect(someLines('a\nb\n', 14)).toEqual({ shown: 'a\nb', hidden: 0, total: 2 });
  });
});

describe('files a search found', () => {
  test('one per line; blank lines and the "none found" answer left out', () => {
    expect(fileList('src/a.ts\n\n  src/b.ts  \n')).toEqual(['src/a.ts', 'src/b.ts']);
    expect(fileList('No files found')).toEqual([]);
    expect(fileList('No matches found\n')).toEqual([]);
  });
});

describe('a step as a line of words (board 14A)', () => {
  test("a command is its own description, as Golaam wrote it; else its first line", async () => {
    const { describeStep } = await import('./tool-views.mjs');
    expect(describeStep('Bash', { command: 'npm test', description: 'Run the cart tests' })).toEqual({ icon: 'term', text: 'Run the cart tests', tail: null });
    expect(describeStep('Bash', { command: 'npm test\necho done' }, { text: 'ok', isError: false }).text).toBe('npm test');
    expect(describeStep('PowerShell', { command: 'Get-Item x' }, { text: 'boom', isError: true }).tail).toEqual({ tone: 'fail', text: 'failed' });
    expect(describeStep('Bash', { command: 'npm test' }, { text: 'ok', isError: false }).tail).toEqual({ tone: 'ok', text: '' });
  });
  test('searches say what they found; reads and edits name the file', async () => {
    const { describeStep } = await import('./tool-views.mjs');
    expect(describeStep('Glob', { pattern: '**/*.ts' }).text).toBe('Looking for **/*.ts');
    expect(describeStep('Glob', { pattern: '**/*.ts' }, { text: 'a.ts\nb.ts\nc.ts' })).toEqual({ icon: 'search', text: 'Found 3 files', tail: { tone: 'plain', text: '**/*.ts' } });
    expect(describeStep('Glob', { pattern: 'x' }, { text: 'No files found' }).text).toBe('Found no files');
    expect(describeStep('Grep', { pattern: 'applyDiscount' }, { text: 'a.ts\nb.ts' }).tail).toEqual({ tone: 'plain', text: '2 files' });
    expect(describeStep('Grep', { pattern: 'x', output_mode: 'content' }, { text: 'a.ts:1:x' }).tail.text).toBe('1 line');
    expect(describeStep('Read', { file_path: 'C:\\Users\\ada\\shop\\src\\discount.ts' },{ text: '1\ta\n2\tb\n3\tc\n' })).toEqual({ icon: 'file', text: 'Read discount.ts', tail: { tone: 'plain', text: '3 lines' } });
    // OpenCode's read wraps the file (found live: a 3-line file said "9 lines"): only its numbered lines count.
    const wrapped = '<path>C:\\w\\notes.md</path>\n<type>file</type>\n<content>\n1: Pelican\n2: second line\n3: third line\n\n(End of file - total 3 lines)\n</content>';
    expect(describeStep('Read', { file_path: 'C:\\w\\notes.md' }, { text: wrapped }).tail).toEqual({ tone: 'plain', text: '3 lines' });
    expect(describeStep('Edit', { file_path: 'src/discount.ts', old_string: 'a', new_string: 'b' })).toEqual({ icon: 'pencil', text: 'Edited discount.ts', tail: { tone: 'counts', added: 1, removed: 1 } });
    expect(describeStep('Write', { file_path: 'notes.md', content: 'x\ny' }).text).toBe('Wrote notes.md');
  });
  test('the web, and any other tool', async () => {
    const { describeStep } = await import('./tool-views.mjs');
    expect(describeStep('WebSearch', { query: 'Node.js LTS' }).text).toBe('Searched the web for “Node.js LTS”');
    expect(describeStep('WebFetch', { url: 'https://nodejs.org/en/blog' }).text).toBe('Read nodejs.org');
    // A document Golaam gave as text (board "PDFs, compared"): what it was, not a line count.
    const read = '<path>C:\\a\\assignment.pdf</path>\n<type>file</type>\n<content>\n1: [assignment.pdf: 4 pages, as text (this model takes no PDFs)]\n2: \n3: — page 1 of 4 —';
    expect(describeStep('Read', { file_path: 'C:\\a\\assignment.pdf' }, { text: read }).tail).toEqual({ tone: 'plain', text: '4 pages, as text (this model takes no PDFs)' });
    expect(describeStep('Memory', {}).icon).toBe('tool');
  });

  test('a picture, a video or a voice says what it makes, never what it leaves out (film R)', () => {
    // Film R (2026-11-27): "MakePicture jewellery, necklace, text, people, hands, logos": the line took the
    // first short input, and the description (the prompt) is long, so it showed the words to avoid.
    const prompt = 'Empty product-photography background, warm cozy scene: soft cream linen fabric surface in the lower third, a few dried pink and cream flowers';
    const input = { prompt, avoid: 'jewellery, necklace, text, people, hands, logos', shape: 'portrait' };
    const made = { text: 'Made 1 picture with Cloudflare Workers AI, FLUX.2 klein 9B (free):\nC:\\h\\warm-bg.jpg' };
    expect(describeStep('MakePicture', input)).toEqual({ icon: 'tool', text: `Picture · ${prompt.slice(0, 69)}…`, tail: null });
    expect(describeStep('mcp__golaam__MakePicture', input, made).tail).toEqual({ tone: 'plain', text: '1 picture' });
    expect(describeStep('MakePicture', { ...input, count: 3 }, { text: 'Made 3 pictures with X:\na\nb\nc' }).tail).toEqual({ tone: 'plain', text: '3 pictures' });
    expect(describeStep('MakePicture', { action: 'list' })).toMatchObject({ text: 'Picture · which engines are connected' });
    expect(describeStep('MakePicture', input, { text: 'no engine', isError: true }).tail).toEqual({ tone: 'fail', text: 'failed' });
    expect(describeStep('MakeVideo', { prompt: 'A slow pan over a teacup' }, { text: 'Made 1 video with Y:\nC:\\v.mp4' })).toMatchObject({ text: 'Video · A slow pan over a teacup', tail: { tone: 'plain', text: '1 video' } });
    expect(describeStep('MakeSpeech', { text: 'Welcome to Ballery.' }).text).toBe('Voice · Welcome to Ballery.');
    // Claude on the plan opens Golaam's skills too: "Used the studio skill", as every other model's step says.
    expect(describeStep('mcp__golaam__skill', { name: 'studio' }).text).toBe('Used the studio skill');
  });
});

describe('a folded run in words', () => {
  test('durations as people say them', async () => {
    const { formatDuration } = await import('./tool-views.mjs');
    expect(formatDuration(18_000)).toBe('18s');
    expect(formatDuration(72_000)).toBe('1m 12s');
    expect(formatDuration(120_000)).toBe('2m');
    expect(formatDuration(3_780_000)).toBe('1h 3m');
  });
  test('"Worked for 18s · 4 steps · 1 failed"; "Working" while it runs; no time when unknown; one step names itself', async () => {
    const { runSummary } = await import('./tool-views.mjs');
    expect(runSummary({ steps: 4, failed: 1, ms: 18_000 })).toBe('Worked for 18s · 4 steps · 1 failed');
    expect(runSummary({ steps: 3, running: true })).toBe('Working · 3 steps');
    expect(runSummary({ steps: 2, ms: null })).toBe('Worked · 2 steps');
    expect(runSummary({ steps: 1, single: 'Read discount.ts' })).toBe('Read discount.ts');
    expect(runSummary({ steps: 1, single: 'Run the tests', failed: 1 })).toBe('Run the tests · failed');
    expect(runSummary({ steps: 1, single: 'Run the tests', running: true })).toBe('Run the tests…');
    // One step folds to its words and how it ended (board 5.2; the user, 2026-10-28: "smart and easier").
    expect(runSummary({ steps: 1, single: 'Mail · saved deposit-form.pdf', tail: '2 pages' })).toBe('Mail · saved deposit-form.pdf · 2 pages');
    expect(runSummary({ steps: 1, single: 'Edited app.ts', tail: '+12 −3' })).toBe('Edited app.ts · +12 −3');
    expect(runSummary({ steps: 1, single: 'Mail · a reply', tail: 'asking you', running: true })).toBe('Mail · a reply…');
    expect(runSummary({ steps: 1, single: 'Run the tests', tail: 'x', failed: 1 })).toBe('Run the tests · failed');
    expect(runSummary({ steps: 2, ms: null, tail: '2 pages' })).toBe('Worked · 2 steps');
  });
});

describe('under each answer (board 13B)', () => {
  test('which model and how long, whichever is known', async () => {
    const { answerMeta } = await import('./tool-views.mjs');
    expect(answerMeta('claude-opus-5', 38_000)).toBe('claude-opus-5 · 38s');
    expect(answerMeta('gpt-4.1-2025-04-14', null)).toBe('gpt-4.1-2025-04-14');
    expect(answerMeta(null, 72_000)).toBe('1m 12s');
    expect(answerMeta('', 0)).toBe('');
  });
  test('Golaam’s mark is the orb, not a G, and breathes only while its answer is written (board 24)', async () => {
    const { answerAvatar } = await import('./tool-views.mjs');
    expect(answerAvatar()).toBe('<div class="avatar" aria-hidden="true"></div>');
    expect(answerAvatar(true)).toBe('<div class="avatar is-live" aria-hidden="true"></div>');
  });
  test('the page agrees: the pill’s orb, breathing while live, still with reduced motion, rested however a turn ends (board 24)', async () => {
    const { readFileSync } = await import('node:fs');
    // Line endings differ by checkout (LF in git, CRLF on Windows); the words do not.
    const read = f => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const css = read('./style.css');
    const transcript = read('./sections/transcript.mjs');
    const chat = read('./chat.js');
    // No letter G left above an answer; the wrap draws answerAvatar.
    expect(transcript).not.toContain('<div class="avatar">G</div>');
    expect(transcript).toContain('answerAvatar(live)');
    // The same paint as the Activity pill's orb.
    const orb = 'radial-gradient(circle at 35% 30%, #f0bb8a 0%, #c97a3a 45%, #6a3a17 100%)';
    expect(css).toContain(`.activity-orb {\n  display: inline-block; flex-shrink: 0; border-radius: 50%;\n  background: ${orb};`);
    const rule = css.slice(css.indexOf('.message.assistant .avatar {'), css.indexOf('.message.user .avatar {', css.indexOf('.message.assistant .avatar {')));
    expect(rule).toContain(orb);
    // The ring is a disc behind the orb that grows and fades (board "A page that holds still", 1A:
    // still-page.test.mjs), no longer a shadow on the orb itself.
    expect(rule).toMatch(/\.message\.assistant \.avatar\.is-live::before \{[^}]*animation: answer-ring/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[^{]*\{\s*\.message\.assistant \.avatar\.is-live::before \{ animation: none; opacity: 0; \}/);
    // A turn starts the orb live, and every way out rests it: the two failed requests and the end,
    // and the answers to /setup-golaam or /update-golaam and to /insights (in their finally).
    expect(chat).toContain('addAssistantWrap({ live: true })');
    expect(chat.match(/restAnswer\(wrap\);/g)?.length).toBe(5);
  });
  test('an answer is read aloud in sentence-sized pieces, none too long', async () => {
    const { speechChunks } = await import('./tool-views.mjs');
    expect(speechChunks('Fixed. The discount was off.\n\n- Cause: percent.\n- Fix: divide by 100!')).toEqual(['Fixed.', 'The discount was off.', '- Cause: percent.', '- Fix: divide by 100!']);
    const long = 'word '.repeat(100).trim();
    const parts = speechChunks(long, 50);
    expect(parts.every(p => p.length <= 50)).toBe(true);
    expect(parts.join(' ')).toBe(long);
    expect(speechChunks('   ')).toEqual([]);
  });

  test('for a picked voice: the first sentence alone (it starts sooner), the rest joined up to the limit', async () => {
    const { speechGroups } = await import('./tool-views.mjs');
    expect(speechGroups(['One.', 'Two.', 'Three.', 'Four.'], 11)).toEqual(['One.', 'Two. Three.', 'Four.']);
    expect(speechGroups(['Only.'])).toEqual(['Only.']);
    expect(speechGroups([])).toEqual([]);
  });
});

describe('Golaam asks, in the chat (board 16)', () => {
  test('a command asks with its own description and shows the exact command', async () => {
    const { permissionWords } = await import('./tool-views.mjs');
    // Board 7: the AI's description is what Golaam says, never the question; the folder is a checked fact.
    expect(permissionWords('Bash', { command: 'npm test -- src/cart', description: 'Run the cart tests', folder: '/Users/kazi/shop' })).toEqual({ title: 'Run this command?', command: 'npm test -- src/cart', path: '', go: 'Run it', says: 'Run the cart tests', folder: '~/shop' });
    expect(permissionWords('Bash', { command: 'ls', description: 'List files.\nand more' }).says).toBe('List files.');
    expect(permissionWords('PowerShell', { command: 'Get-Item x' })).toMatchObject({ title: 'Run this command?', says: '', folder: '' });
  });
  test('an edit names its file; anything else asks by its name', async () => {
    const { permissionWords } = await import('./tool-views.mjs');
    expect(permissionWords('Edit', { file_path: '/Users/kazi/shop/src/discount.ts' })).toEqual({ title: 'Edit discount.ts?', command: '', path: '~/shop/src/discount.ts', go: 'Allow' });
    expect(permissionWords('Write', { file_path: 'notes.md' }).title).toBe('Write notes.md?');
    // Step 7 (U5): a file that does not exist yet is saved, not edited.
    expect(permissionWords('Edit', { file_path: 'C:/w/story.txt', isNew: true })).toEqual({ title: 'Save a new file: story.txt?', command: '', path: 'C:/w/story.txt', go: 'Save it' });
    expect(permissionWords('MakeVideo', { prompt: 'x' })).toEqual({ title: 'Use MakeVideo?', command: '', path: '', go: 'Allow' });
    // Step 7 (U2): what happens, and where, never the tool's name.
    expect(permissionWords('WebFetch', { url: 'https://ca.linkedin.com/jobs/view/1' })).toEqual({ title: 'Read this web page?', command: '', path: 'https://ca.linkedin.com/jobs/view/1', go: 'Read it' });
    expect(permissionWords('WebSearch', { query: 'junior analyst Toronto' })).toEqual({ title: 'Search the web?', command: '', path: 'junior analyst Toronto', go: 'Search' });
    // Step 7 (U10): the exact place, plainly (a guessed "/workspace" became C:\workspace on a yes).
    expect(permissionWords('files outside this folder', { folders: ['C:\\workspace\\*'], file: 'C:\\workspace\\cover-letter.md' })).toEqual({ title: "Use a place outside this chat's folder?", command: '', path: 'C:\\workspace · C:\\workspace\\cover-letter.md', go: 'Allow' });
    expect(permissionWords('files outside this folder', { folders: ['C:/Users/kazi/Downloads/*'], command: 'ls' }).path).toBe('~/Downloads');
    expect(permissionWords(undefined, null).title).toBe('Use a tool?');
  });
});

describe('helpers, skills and other tools, never as raw input', () => {
  test("a helper (Agent) is its own description; a skill says which one and what it was asked", async () => {
    const { describeStep } = await import('./tool-views.mjs');
    expect(describeStep('Agent', { description: 'Research latest news on UNGA 2026', prompt: 'Find the…' })).toEqual({ icon: 'helper', text: 'Research latest news on UNGA 2026', tail: null });
    expect(describeStep('Agent', { description: 'x' }, { text: 'done' }).tail).toEqual({ tone: 'ok', text: '' });
    expect(describeStep('Skill', { skill: 'reach', args: 'latest news United Nations General Assembly 2026' })).toEqual({ icon: 'helper', text: 'Used the reach skill', tail: { tone: 'plain', text: 'latest news United Nations General Assembly 2026' } });
  });
  test('any other tool: its name and its first short text, no JSON', async () => {
    const { describeStep } = await import('./tool-views.mjs');
    expect(describeStep('mcp__notion__search', { query: 'club sponsors', limit: 5 }).text).toBe('mcp__notion__search club sponsors');
    expect(describeStep('Memory', { action: 'remember', text: 'Prefers short answers' }).text).toBe('Memory remember');
    expect(describeStep('Odd', { n: 1 }).text).toBe('Odd');
    for (const name of ['Agent', 'Skill', 'Memory', 'Odd']) expect(describeStep(name, { a: 'b', n: 1 }).text).not.toContain('{');
  });
});

// Board "Mail at the desk": a Mail step says what it did with your mail, as drawn.
describe('a Mail step', () => {
  test('its words (sections/mail-steps.mjs), its own icon, how it ended', async () => {
    const { describeStep, STEP_ICONS } = await import('./tool-views.mjs');
    expect(STEP_ICONS.mail).toBeTruthy();
    expect(describeStep('Mail', { action: 'search', from: 'Sarah Khan' })).toEqual({ icon: 'mail', text: 'Mail · search from Sarah Khan', tail: null });
    expect(describeStep('Mail', { action: 'search', from: 'Sarah Khan' }, { text: '2 found in INBOX, newest first:', isError: false })).toEqual({ icon: 'mail', text: 'Mail · search from Sarah Khan', tail: { tone: 'plain', text: '2 found' } });
    expect(describeStep('Mail', { action: 'send', reply_to: 'X' })).toEqual({ icon: 'mail', text: 'Mail · a reply', tail: { tone: 'plain', text: 'asking you' } });
    expect(describeStep('Mail', { action: 'send', reply_to: 'X' }, { text: 'Sent to s@k.example: "Re: x". It is in your Sent folder.', isError: false }).tail).toEqual({ tone: 'ok', text: 'sent' });
    expect(describeStep('Mail', { action: 'read', id: 'X' }, { text: 'No mailbox is set', isError: true }).tail).toEqual({ tone: 'fail', text: 'failed' });
  });
});

// Step 7 (U8): the step read "MakeDocument C:\Users\…\workspace\price-list.…".
describe('a document made (step 8)', () => {
  test('its words (sections/made-document.mjs) on a document\'s icon, as the Next terminal says them', async () => {
    const { describeStep } = await import('./tool-views.mjs');
    const { madeAnswer } = await import('./sections/made-document.mjs');
    expect(describeStep('MakeDocument', { file: 'C:\\w\\price-list.md' })).toEqual({ icon: 'file', text: 'Documents · Making price-list.pdf', tail: null });
    const text = madeAnswer({ files: ['C:\\w\\price-list.pdf'], pages: 1, words: 64, characters: 297, missingChars: [] });
    expect(describeStep('MakeDocument', { file: 'C:\\w\\price-list.md' }, { text, isError: false })).toEqual({ icon: 'file', text: 'Documents · Made price-list.pdf', tail: { tone: 'plain', text: '1 page' } });
  });
});

describe('a form filled (board 5.2)', () => {
  test('its words (sections/form-fill.mjs) on a document\'s icon, as the Next terminal says them', async () => {
    const { describeStep } = await import('./tool-views.mjs');
    expect(describeStep('FillPdfForm', { action: 'fields', file: 'C:/w/deposit-form.pdf' })).toEqual({ icon: 'file', text: 'Documents · read deposit-form.pdf', tail: null });
    expect(describeStep('FillPdfForm', { action: 'fields', file: 'C:/w/deposit-form.pdf' }, { text: 'deposit-form.pdf: a form with 14 fields on 2 pages, in the order they are on the page.', isError: false })).toEqual({ icon: 'file', text: 'Documents · the form: 14 fields', tail: null });
    const filled = 'Filled a copy: C:\\w\\deposit-form (filled).pdf · 2 pages · 13 of 14 fields filled. The original was not changed.\nFilled:\n- Tenant name = Ana [your profile]\nLeft for the user:\n- Signature: a signature, never filled: the user signs it';
    expect(describeStep('FillPdfForm', { action: 'fill', file: 'C:/w/deposit-form.pdf' }, { text: filled, isError: false })).toEqual({ icon: 'file', text: 'Documents · filled deposit-form (filled).pdf', tail: { tone: 'plain', text: '13 of 14 · signature left for you' } });
  });
});

// Play v2 step 5: Golaam's picks say what they looked through and what they picked, never the raw input.
describe('a Play picks step', () => {
  test('browse names what it looked through, then how many came back', () => {
    expect(describeStep('play_picks', { action: 'browse', type: 'movie', genre: 'Comedy' })).toEqual({ icon: 'play', text: 'Play · looked through your comedy films', tail: null });
    expect(describeStep('play_picks', { action: 'browse' }, { text: '40 titles from the user’s add-ons (id · …):\nmovie:tt1 · A', isError: false }).tail).toEqual({ tone: 'plain', text: '40 titles' });
    expect(describeStep('mcp__golaam__play_picks', { action: 'browse', query: 'Romero' }).text).toBe('Play · searched your add-ons for “Romero”');
  });

  test('pick says how many, and whether they were saved', () => {
    const input = { action: 'pick', picks: [{ id: 'movie:tt1', why: 'x' }, { id: 'movie:tt2', why: 'y' }] };
    expect(describeStep('play_picks', input, { text: 'Saved 2 picks. …', isError: false })).toEqual({ icon: 'play', text: 'Play · picked 2 for tonight', tail: { tone: 'ok', text: "on Play's Home" } });
    expect(describeStep('play_picks', input, { text: 'Not saved: movie:tt9 was not among…', isError: false }).tail).toEqual({ tone: 'fail', text: 'not saved' });
  });
});

// Studio's Edit room, slice 1: a Listen step names the recording, then how many words were heard.
describe('a Listen step', () => {
  test('the file while it listens, the words once heard', () => {
    expect(describeStep('Listen', { file: 'C:/films/review.mp4' })).toEqual({ icon: 'file', text: 'Listen · review.mp4', tail: null });
    expect(describeStep('mcp__golaam__Listen', { file: 'review.mp4' }, { text: 'Heard 18 min 4 s (en) with Groq: 2,431 words.\nSaved:', isError: false }).tail).toEqual({ tone: 'plain', text: '2,431 words' });
  });
});

// Studio's Edit room, slice 2: an edit step reads the words first, then says the new length.
describe('an EditRecording step', () => {
  test('reading the words, then the cut with its old and new length', () => {
    expect(describeStep('EditRecording', { file: 'C:/films/clip.mp4' }).text).toBe('Edit · reading the words of clip.mp4');
    const cut = describeStep('EditRecording', { action: 'cut', file: 'clip.mp4' }, { text: 'Cut 2 words and shortened 1 silence: 0:10 → 0:06.\nSaved', isError: false });
    expect(cut).toEqual({ icon: 'pencil', text: 'Edit · clip.mp4', tail: { tone: 'plain', text: '0:10 → 0:06' } });
  });
});

// Studio's Edit room, slice 3: a clips step says how many were made.
describe('an EditRecording clips step', () => {
  test('the recording, then how many clips', () => {
    expect(describeStep('EditRecording', { action: 'clips', file: 'talk.mp4' }, { text: 'Made 3 clips, tall (the original is unchanged):\nC:/x', isError: false })).toEqual({ icon: 'pencil', text: 'Clips · talk.mp4', tail: { tone: 'plain', text: '3 clips' } });
  });
});

describe('a ReadyToPost step', () => {
  test('which finished thing is packed; then that it is ready', () => {
    expect(describeStep('ReadyToPost', { for: 'C:/p/edits/talk (edit 1).mp4' }).text).toBe('Ready to post · talk (edit 1).mp4');
    expect(describeStep('mcp__golaam__ReadyToPost', { for: 'a.mp4' }, { text: 'Saved what is ready to post for a.mp4 (2 files)', isError: false }).tail).toEqual({ tone: 'plain', text: 'packed' });
  });
});
