import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  asksForCode, claudeProgram, cleanSignInEnv, createClaudeSignIn, looksLikeToken, screenText, signInLink, tokenOnScreen,
} from './claude-signin.mjs';

// Hermetic: a stand-in pseudo-terminal plays back what Claude's own
// `setup-token` drew (measured 2026-12-04, Golaam's bundled 2.1.283); no
// program runs, no network, a throwaway home deleted at the end.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-cpsi-'));
afterAll(() => fs.rmSync(HOME, { recursive: true, force: true }));

const TOKEN = 'sk-ant-oat01-' + 'Ab3_x-'.repeat(15);
const LINK = 'https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&state=s1';
// Ink moves the cursor instead of writing spaces, so words arrive glued by escapes.
const WAITING = `\x1b[2K\x1b[1CThis\x1b[1Cwill\x1b[1Cguide\x1b[1Cyou\r\n\x1b[2mBrowser\x1b[1Cdidn't\x1b[1Copen?\x1b[22m\r\n${LINK}\r\n\x1b[1CPaste\x1b[1Ccode\x1b[1Chere\x1b[1Cif\x1b[1Cprompted\x1b[1C>\x1b[1C`;
const DONE = `\x1b[2K\x1b[1mYour\x1b[1COAuth\x1b[1Ctoken\x1b[1C(valid\x1b[1Cfor\x1b[1C1\x1b[1Cyear):\x1b[22m\r\n\x1b[33m${TOKEN}\x1b[39m\r\n\x1b[2mStore\x1b[1Cthis\x1b[1Ctoken\x1b[1Csecurely.\x1b[22m`;

function fakePty() {
  const runs = [];
  const spawn = (file, args, opts) => {
    const run = { file, args, opts, written: [], killed: false, data: [], exit: [] };
    runs.push(run);
    return {
      pid: 4242,
      onData(fn) { run.data.push(fn); return { dispose() {} }; },
      onExit(fn) { run.exit.push(fn); return { dispose() {} }; },
      write(text) { run.written.push(text); },
      resize() {},
      kill() { run.killed = true; },
    };
  };
  const draw = (run, text) => run.data.forEach(fn => fn(text));
  const end = (run, exitCode = 0) => run.exit.forEach(fn => fn({ exitCode }));
  return { spawn, runs, draw, end };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function signInWith(overrides = {}) {
  const pty = fakePty();
  const saved = [];
  const signIn = createClaudeSignIn({
    program: () => 'C:/golaam/claude.exe',
    spawn: pty.spawn,
    home: path.join(HOME, String(Math.random()).slice(2)),
    save: async token => { saved.push(token); },
    env: { PATH: 'p', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 'old', OPENAI_API_KEY: 'o', BROWSER: 'b' },
    platform: 'win32',
    ...overrides,
  });
  return { signIn, pty, saved };
}

describe('reading the screen of Claude\'s sign-in', () => {
  test('escapes become spaces, so glued words come apart and the token stands alone', () => {
    const text = screenText(DONE);
    expect(text).toContain('Your OAuth token');
    expect(tokenOnScreen(text)).toBe(TOKEN);
    expect(tokenOnScreen(screenText(WAITING))).toBeNull();
  });

  test('the backup link and the "paste code" prompt are found', () => {
    const text = screenText(WAITING);
    expect(signInLink(text)).toBe(LINK);
    expect(asksForCode(text)).toBe(true);
    expect(asksForCode(screenText(DONE))).toBe(false);
  });

  test('a token is told apart from the code Claude\'s page shows', () => {
    expect(looksLikeToken(TOKEN)).toBe(true);
    expect(looksLikeToken(`  ${TOKEN}\n`)).toBe(true);
    expect(looksLikeToken('AbCdEf0123456789abcdef#state-xyz')).toBe(false);
    expect(looksLikeToken('')).toBe(false);
  });
});

describe('Golaam\'s own copy of Claude\'s program', () => {
  const found = want => file => file === want;
  const resolve = name => `/r/${name}`;
  test('the Agent SDK\'s package for this computer, as the SDK itself finds it', () => {
    expect(claudeProgram({ resolve, platform: 'win32', arch: 'x64', exists: found('/r/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe') }))
      .toBe('/r/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe');
    expect(claudeProgram({ resolve, platform: 'darwin', arch: 'arm64', exists: found('/r/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude') }))
      .toBe('/r/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude');
    expect(claudeProgram({ resolve, platform: 'linux', arch: 'x64', musl: false, exists: found('/r/@anthropic-ai/claude-agent-sdk-linux-x64-musl/claude') }))
      .toBe('/r/@anthropic-ai/claude-agent-sdk-linux-x64-musl/claude');
  });
  test('none installed: null, never a guess', () => {
    expect(claudeProgram({ resolve, platform: 'darwin', arch: 'x64', exists: () => false })).toBeNull();
  });
});

describe('the environment Claude\'s sign-in runs in', () => {
  test('no keys or old tokens; Claude\'s folder is Golaam\'s own, never ~/.claude', () => {
    const env = cleanSignInEnv({ PATH: 'p', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't', GITHUB_TOKEN: 'g', MY_SECRET: 's', BROWSER: 'b' }, '/g/claude-signin');
    expect(env).toEqual({ PATH: 'p', BROWSER: 'b', CLAUDE_CONFIG_DIR: '/g/claude-signin' });
  });
});

describe('Sign in', () => {
  test('runs setup-token in a pseudo-terminal; the browser opens; the token is caught and saved', async () => {
    const { signIn, pty, saved } = signInWith();
    expect((await signIn.start()).status).toBe('waiting');
    const run = pty.runs[0];
    expect(run.file).toBe('C:/golaam/claude.exe');
    expect(run.args).toEqual(['setup-token']);
    expect(run.opts.cols).toBeGreaterThanOrEqual(300);
    expect(run.opts.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(run.opts.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(run.opts.env.CLAUDE_CONFIG_DIR).toContain('claude-signin');

    pty.draw(run, WAITING);
    expect(signIn.status()).toMatchObject({ status: 'waiting', url: LINK });

    pty.draw(run, DONE);
    await settle();
    expect(saved).toEqual([TOKEN]);
    expect(signIn.status().status).toBe('done');
    expect(run.killed).toBe(true);
    // The token is never handed back to a screen.
    expect(JSON.stringify(signIn.status())).not.toContain(TOKEN);
  });

  // Launch night (2026-12-15), the first user's Mac: Claude's page said "You're all set up", the same
  // program run by hand in Terminal printed the token, but Golaam said "Claude's sign-in stopped before it
  // finished". On a Mac a pseudo-terminal can drop what a program wrote just before it ended, and the token
  // is the last thing setup-token writes. A shell around it keeps the terminal open a moment longer.
  test('on a Mac or Linux the program runs inside a shell that holds its screen open after it ends, so the token it writes last is read', async () => {
    for (const platform of ['darwin', 'linux']) {
      const { signIn, pty, saved } = signInWith({ platform, program: () => '/Users/me/golaam/claude' });
      expect((await signIn.start()).status).toBe('waiting');
      const run = pty.runs[0];
      expect(run.file).toBe('/bin/sh');
      expect(run.args[0]).toBe('-c');
      expect(run.args[1]).toContain('"$0" setup-token');
      expect(run.args[1]).toContain('sleep');
      expect(run.args[2]).toBe('/Users/me/golaam/claude');
      expect(run.opts.env.CLAUDE_CONFIG_DIR).toContain('claude-signin');
      pty.draw(run, DONE);
      await settle();
      expect(saved).toEqual([TOKEN]);
      expect(signIn.status().status).toBe('done');
    }
  });

  // 2026-12-16, a friend's Windows laptop after launch: Claude's page showed the code, it went in Golaam's
  // box, and nothing happened. Measured with Golaam's own Claude program: a code and its Enter written
  // together arrive as one paste, the Enter is typed into the box as text and never pressed, and the
  // program waits forever. The Enter has to come on its own, a moment later.
  test('the code Claude\'s page shows goes to the program, Enter pressed on its own after it, then the token is caught', async () => {
    const { signIn, pty, saved } = signInWith({ enterGapMs: 5 });
    await signIn.start();
    const run = pty.runs[0];
    pty.draw(run, WAITING);
    expect((await signIn.code(' AbCdEf0123456789#state-xyz ')).status).toBe('checking');
    expect(run.written).toEqual(['AbCdEf0123456789#state-xyz']);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(run.written).toEqual(['AbCdEf0123456789#state-xyz', '\r']);
    pty.draw(run, DONE);
    await settle();
    expect(saved).toEqual([TOKEN]);
  });

  test('a code Claude refuses ends the sign-in in words at once, not after 10 minutes', async () => {
    const { signIn, pty, saved } = signInWith({ enterGapMs: 1 });
    await signIn.start();
    const run = pty.runs[0];
    pty.draw(run, WAITING);
    await signIn.code('Old0123456789abcdef#state-old');
    await new Promise(resolve => setTimeout(resolve, 10));
    pty.draw(run, '\x1b[31mOAuth\x1b[1Cerror:\x1b[1CRequest\x1b[1Cfailed\x1b[1Cwith\x1b[1Cstatus\x1b[1Ccode\x1b[1C400\x1b[39m\r\nPress\x1b[1CEnter\x1b[1Cto\x1b[1Cretry.');
    expect(signIn.status()).toMatchObject({ status: 'failed' });
    expect(signIn.status().message).toMatch(/did not accept that code/);
    expect(signIn.status().message).toMatch(/Sign in/);
    expect(run.killed).toBe(true);
    expect(saved).toEqual([]);
  });

  test('the Enter is not sent to a sign-in that was cancelled in between', async () => {
    const { signIn, pty } = signInWith({ enterGapMs: 5 });
    await signIn.start();
    const run = pty.runs[0];
    pty.draw(run, WAITING);
    await signIn.code('AbCdEf0123456789#state-xyz');
    signIn.cancel();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(run.written).toEqual(['AbCdEf0123456789#state-xyz']);
  });

  test('the same box takes a token from claude setup-token, with or without a sign-in running', async () => {
    const { signIn, pty, saved } = signInWith();
    expect((await signIn.code(TOKEN)).status).toBe('done');
    await signIn.start();
    expect((await signIn.code(`${TOKEN}\n`)).status).toBe('done');
    expect(saved).toEqual([TOKEN, TOKEN]);
    expect(pty.runs[0].killed).toBe(true);
    expect(pty.runs[0].written).toEqual([]);
  });

  test('a code with nothing waiting, or a paste that is not one, is refused in words', async () => {
    const { signIn } = signInWith();
    expect((await signIn.code('AbCdEf0123456789#s')).message).toMatch(/Sign in/);
    await signIn.start();
    expect((await signIn.code('two words')).error).toMatch(/code/);
    expect((await signIn.code('')).error).toMatch(/code/);
  });

  test('the program stopping before a token: failed, and saying to try again', async () => {
    const { signIn, pty, saved } = signInWith({ endGraceMs: 5 });
    await signIn.start();
    pty.end(pty.runs[0], 1);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(signIn.status()).toMatchObject({ status: 'failed' });
    expect(signIn.status().message).toMatch(/Sign in/);
    expect(saved).toEqual([]);
  });

  // 2026-12-16, the user's own Windows PC: Sign in, Claude's page, Approve, "you're all set up"; Claude's
  // program had written the account into its folder, yet Golaam said "stopped before it finished" 26 s
  // after Sign in and saved nothing. The end was taken as final, and anything read after it was thrown
  // away. Every computer, not only a Mac: words that come just after the end still count.
  test('the token written just as the program ends is still caught, on Windows, a Mac and Linux', async () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      const { signIn, pty, saved } = signInWith({ platform, endGraceMs: 50 });
      await signIn.start();
      const run = pty.runs[0];
      pty.draw(run, WAITING);
      pty.end(run, 0);
      pty.draw(run, DONE);
      await settle();
      expect(saved).toEqual([TOKEN]);
      expect(signIn.status().status).toBe('done');
    }
  });

  test('a sign-in that ends without a token says why in Golaam\'s log, never the token, and leaves no folder behind', async () => {
    const lines = [];
    const { signIn, pty } = signInWith({ endGraceMs: 5, log: m => lines.push(m) });
    await signIn.start();
    const run = pty.runs[0];
    const dir = run.opts.cwd;
    expect(fs.existsSync(dir)).toBe(true);
    pty.draw(run, `${WAITING}\r\nSomething\x1b[1Cwent\x1b[1Cwrong ${TOKEN}`);
    pty.end(run, 3);
    await new Promise(resolve => setTimeout(resolve, 1700));
    expect(signIn.status().status).toBe('failed');
    const said = lines.join('\n');
    expect(said).toContain('exit 3');
    expect(said).toContain('Something went wrong');
    expect(said).not.toContain(TOKEN);
    // Claude's program keeps the account's name and email there: gone with the sign-in.
    expect(fs.existsSync(dir)).toBe(false);
  });

  test('Cancel stops the program; a second Sign in stops the first', async () => {
    const { signIn, pty } = signInWith();
    await signIn.start();
    await signIn.start();
    expect(pty.runs[0].killed).toBe(true);
    signIn.cancel();
    expect(pty.runs[1].killed).toBe(true);
    expect(signIn.status().status).toBe('idle');
    // A late screen from a stopped run changes nothing.
    pty.draw(pty.runs[0], DONE);
    await settle();
    expect(signIn.status().status).toBe('idle');
  });

  test('nobody answers for 10 minutes: it stops by itself', async () => {
    let fire = null;
    const { signIn, pty } = signInWith({ setTimer: fn => { fire = fn; return 1; }, clearTimer: () => {} });
    await signIn.start();
    fire();
    expect(signIn.status()).toMatchObject({ status: 'failed' });
    expect(pty.runs[0].killed).toBe(true);
  });

  test('without Golaam\'s copy of the program: says so, and how to go on', async () => {
    const { signIn, pty } = signInWith({ program: () => null });
    const state = await signIn.start();
    expect(state.status).toBe('failed');
    expect(state.message).toMatch(/setup-token/);
    expect(pty.runs).toEqual([]);
  });
});
