import { describe, expect, test } from 'bun:test';
import {
  BROWSER_REAL, MAIL_SEND, MODES, SKILL_LEARN, cardFor, decide, fallbackMode, evaluate, modeAgent, modeRules, questionAnswers, questionCardFor, sessionRules, wildcardMatch,
} from './opencode-modes.mjs';
import { lastingFrom } from './own-rules.mjs';

// OpenCode's build agent's own rules, as GET /agent gives them (the parts that
// matter here; packages/opencode/src/agent/agent.ts defaults), then Golaam's
// config "*": ask on the end.
const BUILD = [
  { permission: '*', pattern: '*', action: 'allow' },
  { permission: 'doom_loop', pattern: '*', action: 'ask' },
  { permission: 'external_directory', pattern: '*', action: 'ask' },
  { permission: 'external_directory', pattern: 'C:/tmp/opencode/*', action: 'allow' },
  { permission: 'read', pattern: '*', action: 'allow' },
  { permission: 'read', pattern: '*.env', action: 'ask' },
  { permission: 'read', pattern: '*.env.*', action: 'ask' },
  { permission: 'read', pattern: '*.env.example', action: 'allow' },
  { permission: 'question', pattern: '*', action: 'allow' },
  { permission: '*', pattern: '*', action: 'ask' },
];

// What OpenCode would decide for the chat's own session: agent rules, then the
// session's. decide() on the mode rules alone must agree with it.
const asOpenCode = (mode, req) => decide([...BUILD, ...modeRules(mode, BUILD)], req);
const ask = (permission, ...patterns) => ({ permission, patterns });

const BASH = ask('bash', 'rm -rf build');
const EDIT = ask('edit', 'src/app.js');
const READ = ask('read', 'src/app.js');
const READ_ENV = ask('read', 'config/.env');
const FETCH = ask('webfetch', 'https://example.com');
const MCP = ask('notion_search', '*');

describe("Golaam's modes as OpenCode rules", () => {
  test('Ask each time: reading goes ahead; commands, edits, the web and add-on tools ask', () => {
    const r = modeRules('default', BUILD);
    expect(decide(r, READ)).toBe('once');
    expect(decide(r, ask('grep', '*'))).toBe('once');
    for (const req of [BASH, EDIT, FETCH, MCP]) expect(decide(r, req)).toBe('ask');
  });

  test("OpenCode's own care is kept: a .env file still asks, its temp folder does not", () => {
    const r = modeRules('default', BUILD);
    expect(decide(r, READ_ENV)).toBe('ask');
    expect(decide(r, ask('read', '.env.example'))).toBe('once');
    expect(decide(r, ask('external_directory', 'C:/tmp/opencode/*'))).toBe('once');
    expect(decide(r, ask('external_directory', 'D:/other/*'))).toBe('ask');
  });

  test('Accept edits: edits go ahead, commands still ask', () => {
    const r = modeRules('acceptEdits', BUILD);
    expect(decide(r, EDIT)).toBe('once');
    expect(decide(r, BASH)).toBe('ask');
  });

  test('Plan only: edits are refused, commands ask, and it runs on the plan agent', () => {
    const r = modeRules('plan', BUILD);
    expect(decide(r, EDIT)).toBe('reject');
    expect(decide(r, BASH)).toBe('ask');
    expect(decide(r, READ)).toBe('once');
    expect(modeAgent('plan')).toBe('plan');
    expect(modeAgent('default')).toBe('build');
  });

  test('Never ask: whatever would ask is refused; reading still works', () => {
    const r = modeRules('dontAsk', BUILD);
    for (const req of [BASH, EDIT, FETCH, MCP, READ_ENV, ask('question', '*')]) expect(decide(r, req)).toBe('reject');
    expect(decide(r, READ)).toBe('once');
    expect(r.some(x => x.action === 'ask')).toBe(false);
  });

  test('Bypass: everything goes ahead', () => {
    const r = modeRules('bypassPermissions', BUILD);
    for (const req of [BASH, EDIT, FETCH, MCP, READ_ENV]) expect(decide(r, req)).toBe('once');
  });

  test('the model cannot switch modes itself, in any mode that asks', () => {
    for (const mode of ['default', 'acceptEdits', 'plan', 'dontAsk']) {
      expect(decide(modeRules(mode, BUILD), ask('plan_exit', '*'))).toBe('reject');
    }
  });

  test("the chat's rules decide as OpenCode itself does, in every mode", () => {
    for (const mode of MODES) {
      for (const req of [BASH, EDIT, READ, READ_ENV, FETCH, MCP]) {
        expect(decide(modeRules(mode, BUILD), req)).toBe(asOpenCode(mode, req));
      }
    }
  });

  test('what OpenCode is given holds no deny: a refusal becomes an ask the engine refuses', () => {
    for (const mode of MODES) {
      const given = sessionRules(modeRules(mode, BUILD));
      expect(given.some(r => r.action === 'deny')).toBe(false);
      // Nothing the mode allows is changed, and nothing it refuses is allowed.
      for (const req of [BASH, EDIT, READ, READ_ENV, FETCH, MCP]) {
        const real = decide(modeRules(mode, BUILD), req);
        const told = decide(given, req);
        expect(told === real || (real === 'reject' && told === 'ask')).toBe(true);
      }
    }
  });

  test("without the agent's rules it is stricter, never looser", () => {
    expect(decide(modeRules('default', []), READ)).toBe('ask');
    expect(decide(modeRules('dontAsk', []), READ)).toBe('reject');
  });

  test('one refused pattern refuses the whole step', () => {
    const r = [{ permission: 'bash', pattern: '*', action: 'allow' }, { permission: 'bash', pattern: 'rm *', action: 'deny' }];
    expect(decide(r, ask('bash', 'ls', 'rm x'))).toBe('reject');
    expect(evaluate(r, 'bash', 'ls')).toBe('allow');
  });
});

describe("OpenCode's wildcard, copied", () => {
  test('matches as packages/core/src/util/wildcard.ts does', () => {
    expect(wildcardMatch('config/.env', '*.env')).toBe(true);
    expect(wildcardMatch('C:\\tmp\\opencode\\a.txt', 'C:/tmp/opencode/*')).toBe(true);
    expect(wildcardMatch('git status', 'git status *')).toBe(true); // "x *" also matches "x"
    expect(wildcardMatch('a.b', 'a?b')).toBe(true);
    expect(wildcardMatch('README.MD', 'readme.md', 'win32')).toBe(true);
    expect(wildcardMatch('README.MD', 'readme.md', 'linux')).toBe(false);
  });
});

describe('the cards the page shows', () => {
  test('a command shows the command; an edit shows the file', () => {
    expect(cardFor({ permission: 'bash', patterns: ['seq *'], metadata: { command: 'seq 1 300' }, tool: { callID: 'c1' } }))
      .toEqual({ toolName: 'Bash', input: { command: 'seq 1 300' }, toolUseId: 'c1' });
    const edit = cardFor({ permission: 'edit', patterns: ['a.js'], metadata: { filepath: 'C:/demo/a.js', diff: '+x' } });
    expect(edit.toolName).toBe('Edit');
    expect(edit.input.file_path).toBe('C:/demo/a.js');
  });

  test("a Golaam tool's own card: MakeVideo with its inputs, so the page prices it as before", () => {
    const input = { prompt: 'a cat', seconds: 5, engine: 'fal' };
    expect(cardFor({ permission: 'MakeVideo', patterns: ['fal'], metadata: { card: { toolName: 'MakeVideo', input } }, tool: { callID: 'c7' } }))
      .toEqual({ toolName: 'MakeVideo', input, toolUseId: 'c7' });
  });

  test('anything else keeps its name and what it asked with', () => {
    const c = cardFor({ permission: 'notion_search', patterns: ['*'], metadata: { q: 'x' } });
    expect(c.toolName).toBe('notion_search');
    expect(c.input).toEqual({ q: 'x', patterns: ['*'] });
  });

  test("a question becomes the page's question card, and its answers go back in order", () => {
    const q = {
      questions: [
        { question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'warm' }], multiple: false },
        { question: 'Which sizes?', header: 'Size', options: [{ label: 'S', description: '' }, { label: 'M', description: '' }], multiple: true },
        { question: 'Skipped?', header: 'x', options: [] },
      ],
      tool: { callID: 'c9' },
    };
    const card = questionCardFor(q);
    expect(card.toolName).toBe('AskUserQuestion');
    expect(card.input.questions[1]).toEqual({ question: 'Which sizes?', header: 'Size', options: [{ label: 'S', description: '' }, { label: 'M', description: '' }], multiSelect: true });
    expect(questionAnswers(q, { 'Which colour?': 'Red', 'Which sizes?': 'S, M' })).toEqual([['Red'], ['S, M'], []]);
  });
});

// Board "Mail at the desk" (step 4): an email goes out only after the user's yes on that exact email.
describe('sending an email: asked in every mode', () => {
  const SEND = { permission: MAIL_SEND, patterns: ['mail:abc123'] };

  test('every mode that someone can answer asks, Bypass too; "Never ask" refuses', () => {
    for (const mode of ['default', 'acceptEdits', 'plan', 'bypassPermissions']) {
      expect([mode, decide(modeRules(mode, BUILD), SEND)]).toEqual([mode, 'ask']);
      // OpenCode itself asks too: the send rule comes after the mode's "*".
      expect([mode, asOpenCode(mode, SEND)]).toEqual([mode, 'ask']);
    }
    expect(decide(modeRules('dontAsk', BUILD), SEND)).toBe('reject');
  });

  test('"Always allow" never answers it; your "Never" still refuses it', () => {
    const always = [{ kind: MAIL_SEND, pattern: '*', action: 'allow' }];
    expect(decide(modeRules('default', BUILD), SEND, undefined, always)).toBe('ask');
    expect(decide(modeRules('bypassPermissions', BUILD), SEND, undefined, always)).toBe('ask');
    expect(decide(modeRules('bypassPermissions', BUILD), SEND, undefined, [{ kind: MAIL_SEND, pattern: '*', action: 'deny' }])).toBe('reject');
    // An "Always allow" pressed on its card makes no lasting rule.
    expect(lastingFrom({ permission: MAIL_SEND, patterns: ['mail:abc123'], always: [] })).toEqual([]);
  });

  test("a chat's session rules as OpenCode gets them keep the ask after the mode's own", () => {
    for (const mode of MODES) {
      const rules = sessionRules(modeRules(mode, BUILD));
      expect(evaluate(rules, MAIL_SEND, 'mail:abc123')).toBe('ask');
    }
  });
});

// Board H1: a browser step for real (sends, pays, submits, signs, deletes) only on the user's yes on that step.
describe('a browser step for real: asked in every mode', () => {
  const REAL = { permission: BROWSER_REAL, patterns: ['shop.example'] };

  test('every mode that someone can answer asks, Bypass too; "Never ask" refuses', () => {
    for (const mode of ['default', 'acceptEdits', 'plan', 'bypassPermissions']) {
      expect([mode, decide(modeRules(mode, BUILD), REAL)]).toEqual([mode, 'ask']);
      expect([mode, asOpenCode(mode, REAL)]).toEqual([mode, 'ask']);
    }
    expect(decide(modeRules('dontAsk', BUILD), REAL)).toBe('reject');
  });

  test('"Always allow" never answers it; your "Never" still refuses it; an ordinary step is as before', () => {
    expect(decide(modeRules('bypassPermissions', BUILD), REAL, undefined, [{ kind: BROWSER_REAL, pattern: '*', action: 'allow' }])).toBe('ask');
    expect(decide(modeRules('default', BUILD), REAL, undefined, [{ kind: BROWSER_REAL, pattern: '*', action: 'deny' }])).toBe('reject');
    expect(lastingFrom({ permission: BROWSER_REAL, patterns: ['shop.example'], always: ['shop.example'] })).toEqual([]);
    expect(decide(modeRules('bypassPermissions', BUILD), { permission: 'browser', patterns: ['shop.example'] })).toBe('once');
  });

  test("a chat's session rules as OpenCode gets them keep the ask after the mode's own", () => {
    for (const mode of MODES) expect(evaluate(sessionRules(modeRules(mode, BUILD)), BROWSER_REAL, 'shop.example')).toBe('ask');
  });
});

// Board 5.4 (L2a): a skill to keep changes how Golaam works in every chat after: the user's yes on its words, every mode.
describe('a skill to keep: asked in every mode', () => {
  const LEARN = { permission: SKILL_LEARN, patterns: ['skill:cover-letters'] };
  test('Bypass asks too; "Never ask" refuses (nothing kept); "Always" never answers it', () => {
    for (const mode of ['default', 'acceptEdits', 'plan', 'bypassPermissions']) expect([mode, decide(modeRules(mode, BUILD), LEARN)]).toEqual([mode, 'ask']);
    expect(decide(modeRules('dontAsk', BUILD), LEARN)).toBe('reject');
    expect(decide(modeRules('bypassPermissions', BUILD), LEARN, undefined, [{ kind: SKILL_LEARN, pattern: '*', action: 'allow' }])).toBe('ask');
    for (const mode of MODES) expect(evaluate(sessionRules(modeRules(mode, BUILD)), SKILL_LEARN, 'skill:cover-letters')).toBe('ask');
  });
});

// Security review H1 (golaam/evals/security/REPORT.md): a chat that names no mode, or one Golaam does
// not know, runs in "Ask each time", never Bypass: a missing mode must fail closed. The page always
// names its mode (a chat you put in Bypass stays in Bypass); only a pin set on purpose changes this.
describe('the mode a chat falls back on', () => {
  test('no mode named: Ask each time', () => {
    expect(fallbackMode({})).toBe('default');
  });
  test('a mode Golaam does not know: Ask each time', () => {
    expect(fallbackMode({ GOLAAM_WEB_PERMISSION_MODE: 'yolo' })).toBe('default');
  });
  test('a pin set on purpose is kept, Bypass included', () => {
    expect(fallbackMode({ GOLAAM_WEB_PERMISSION_MODE: 'bypassPermissions' })).toBe('bypassPermissions');
    expect(fallbackMode({ GOLAAM_WEB_PERMISSION_MODE: 'plan' })).toBe('plan');
  });
});

// Security review H2: in Bypass a browser step on a site you are signed in to asks (its pattern says so,
// plugins/browser.mjs); on other sites Bypass goes on without asking. Every other mode asks for both.
describe('a browser step on a site you are signed in to', () => {
  const signedIn = { permission: 'browser', patterns: ['signed-in:mail.google.com'] };
  const other = { permission: 'browser', patterns: ['news.example'] };
  test('Bypass asks about it, and only about it', () => {
    expect(decide(modeRules('bypassPermissions'), signedIn)).toBe('ask');
    expect(decide(modeRules('bypassPermissions'), other)).toBe('once');
  });
  test('your own lasting rules see the plain site: a "never" on it still refuses, an "always" still answers', () => {
    const never = [{ kind: 'browser', pattern: 'mail.google.com', action: 'deny' }];
    const always = [{ kind: 'browser', pattern: 'mail.google.com', action: 'allow' }];
    expect(decide(modeRules('bypassPermissions'), signedIn, undefined, never)).toBe('reject');
    expect(decide(modeRules('default'), signedIn, undefined, never)).toBe('reject');
    expect(decide(modeRules('bypassPermissions'), signedIn, undefined, always)).toBe('once');
  });
  test('the other modes: as before', () => {
    expect(decide(modeRules('default'), signedIn)).toBe('ask');
    expect(decide(modeRules('default'), other)).toBe('ask');
    expect(decide(modeRules('dontAsk'), signedIn)).toBe('reject');
  });
});
