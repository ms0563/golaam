import { describe, expect, test } from 'bun:test';
import { cleanRule, lastingFrom, ownSessionRules, ownVerdict, ruleWords } from './own-rules.mjs';
import { BROWSER_REAL, MAIL_SEND, SKILL_LEARN, decide, modeRules } from './opencode-modes.mjs';

// Board "Batch 3, drawn", C (C1a, C2a): your own lasting rules on top of the mode, one list for both screens.
const home = 'C:/Users/me';
const P = 'win32';
const bash = command => ({ permission: 'bash', patterns: [command], always: [`${command.split(' ').slice(0, 2).join(' ')} *`], metadata: { command } });
const edit = file => ({ permission: 'edit', patterns: ['notes/a.md'], always: ['*'], metadata: { filepath: file } });
const fetchAsk = url => ({ permission: 'webfetch', patterns: [url], always: ['*'], metadata: { url } });

describe('a rule as you type it', () => {
  test('a command matches itself and anything after it; a folder everything in it; a website by its name', () => {
    expect(cleanRule({ kind: 'bash', pattern: 'npm test', action: 'allow' }, home, P)).toEqual({ kind: 'bash', pattern: 'npm test *', action: 'allow' });
    expect(cleanRule({ kind: 'edit', pattern: '~/Documents/notes', action: 'allow' }, home, P)).toEqual({ kind: 'edit', pattern: 'C:/Users/me/Documents/notes/*', action: 'allow' });
    expect(cleanRule({ kind: 'webfetch', pattern: 'https://en.wikipedia.org/wiki/Rice', action: 'allow' }, home, P)).toEqual({ kind: 'webfetch', pattern: 'en.wikipedia.org', action: 'allow' });
    expect(cleanRule({ kind: 'websearch', pattern: '', action: 'deny' }, home, P)).toEqual({ kind: 'websearch', pattern: '*', action: 'deny' });
    expect(cleanRule({ kind: 'bash', pattern: '  ', action: 'allow' }, home, P)).toBeNull();
    expect(cleanRule({ kind: 'bash', pattern: 'ls', action: 'maybe' }, home, P)).toBeNull();
  });
  test('in words, as both screens list them', () => {
    expect(ruleWords({ kind: 'edit', pattern: 'C:/Users/me/Documents/notes/*' }, home)).toEqual({ what: 'Edit', shown: '~/Documents/notes/*' });
    expect(ruleWords({ kind: 'bash', pattern: 'npm test *' }, home)).toEqual({ what: 'Run', shown: 'npm test *' });
    // Step 7 (U2): a site's "Always allow" in words a person reads.
    expect(ruleWords({ kind: 'webfetch', pattern: 'ca.linkedin.com' }, home)).toEqual({ what: 'Read pages on', shown: 'ca.linkedin.com' });
    expect(ruleWords({ kind: 'mcp_notion', pattern: '*' }, home)).toEqual({ what: 'mcp_notion', shown: 'anything' });
  });
});

describe('a step against your rules', () => {
  const own = [
    { kind: 'bash', pattern: 'npm test *', action: 'allow' },
    { kind: 'bash', pattern: 'git push --force*', action: 'deny' },
    { kind: 'edit', pattern: 'C:/Users/me/Documents/notes/*', action: 'allow' },
    { kind: 'edit', pattern: 'C:/Windows/*', action: 'deny' },
    { kind: 'webfetch', pattern: 'en.wikipedia.org', action: 'allow' },
  ];
  test('always, never, or not covered (the mode decides)', () => {
    expect(ownVerdict(own, bash('npm test --watch'), P)).toBe('allow');
    expect(ownVerdict(own, bash('git push --force origin main'), P)).toBe('deny');
    expect(ownVerdict(own, bash('npm install'), P)).toBeNull();
    expect(ownVerdict(own, edit('C:\\Users\\me\\Documents\\notes\\a.md'), P)).toBe('allow');
    expect(ownVerdict(own, edit('C:\\WINDOWS\\system.ini'), P)).toBe('deny');
    expect(ownVerdict(own, fetchAsk('https://en.wikipedia.org/wiki/Rice'), P)).toBe('allow');
    expect(ownVerdict(own, fetchAsk('https://example.com/'), P)).toBeNull();
  });
  // Break-it M5 (2026-10-30): a Mac's disk ignores case (APFS), so /Users/me/Secret and /users/me/SECRET are
  // one folder, and the shell even runs `RM` as `rm`; but a "never" matched case only on Windows. On a Mac a
  // "never" ignores case; an "always" stays exact (a wider never is safe, a wider always is not).
  test('on a Mac, "never" ignores case; "always" does not; Linux matches case exactly', () => {
    const mine = [
      { kind: 'edit', pattern: '/Users/me/Secret/*', action: 'deny' },
      { kind: 'bash', pattern: 'rm -rf *', action: 'deny' },
      { kind: 'edit', pattern: '/Users/me/notes/*', action: 'allow' },
    ];
    expect(ownVerdict(mine, edit('/users/me/SECRET/plan.md'), 'darwin')).toBe('deny');
    expect(ownVerdict(mine, bash('RM -RF /tmp/x'), 'darwin')).toBe('deny');
    expect(ownVerdict(mine, edit('/Users/me/NOTES/a.md'), 'darwin')).toBeNull();
    expect(ownVerdict(mine, edit('/Users/me/notes/a.md'), 'darwin')).toBe('allow');
    expect(ownVerdict(mine, edit('/users/me/SECRET/plan.md'), 'linux')).toBeNull();
    expect(ownVerdict(mine, edit('/Users/me/Secret/plan.md'), 'linux')).toBe('deny');
  });
  test('with the mode: "always" answers only what the mode would ask; "never" wins in every mode, Bypass too', () => {
    expect(decide(modeRules('default'), bash('npm test'), P, own)).toBe('once');
    expect(decide(modeRules('default'), bash('npm install'), P, own)).toBe('ask');
    expect(decide(modeRules('bypassPermissions'), bash('git push --force'), P, own)).toBe('reject');
    expect(decide(modeRules('bypassPermissions'), bash('npm install'), P, own)).toBe('once');
    // Plan only changes nothing, even where you said always.
    expect(decide(modeRules('plan'), edit('C:/Users/me/Documents/notes/a.md'), P, own)).toBe('reject');
  });
  test('"never" kinds make the engine ask Golaam first, so a mode that allows by itself still meets the rule', () => {
    expect(ownSessionRules(own)).toEqual([{ permission: 'bash', pattern: '*', action: 'ask' }, { permission: 'edit', pattern: '*', action: 'ask' }]);
    expect(ownSessionRules([{ kind: 'bash', pattern: 'npm test *', action: 'allow' }])).toEqual([]);
  });
});

describe('"Always allow" on an ask: a narrow lasting rule, not everything of its kind', () => {
  test("a command: the engine's own pattern; an edit: that file's folder; a fetch: that website", () => {
    expect(lastingFrom(bash('npm test --watch'), P)).toEqual([{ kind: 'bash', pattern: 'npm test *', action: 'allow' }]);
    expect(lastingFrom(edit('C:\\Users\\me\\Documents\\notes\\a.md'), P)).toEqual([{ kind: 'edit', pattern: 'C:/Users/me/Documents/notes/*', action: 'allow' }]);
    expect(lastingFrom(fetchAsk('https://en.wikipedia.org/wiki/Rice'), P)).toEqual([{ kind: 'webfetch', pattern: 'en.wikipedia.org', action: 'allow' }]);
    expect(lastingFrom({ permission: 'websearch', patterns: ['rice'], always: ['*'], metadata: {} }, P)).toEqual([{ kind: 'websearch', pattern: '*', action: 'allow' }]);
    expect(lastingFrom({ permission: 'doom_loop', patterns: ['*'], always: ['*'] }, P)).toEqual([]);
  });
});

// Security review L8: the asks only a yes on that one step answers (opencode-modes.mjs YES_EACH_TIME)
// never become a lasting rule, the skill to keep included (it was missing; decide() kept it safe anyway).
describe('a yes on that one step is never kept for good', () => {
  test('an email, a browser step for real, a skill to keep', () => {
    for (const permission of [MAIL_SEND, BROWSER_REAL, SKILL_LEARN]) {
      expect(lastingFrom({ permission, patterns: ['*'], always: ['*'], metadata: {} }, P)).toEqual([]);
    }
  });
});
