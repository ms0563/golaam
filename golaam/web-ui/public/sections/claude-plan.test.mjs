import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CODE_LABEL, CODE_PLACEHOLDER, SIGN_IN, signInWords } from './claude-plan.mjs';

// Board 2026-12-04 (choice A): Claude (your plan) signs in with one button, no
// terminal. Before it, the form said "1. In a terminal, run claude setup-token",
// and a person without a working `claude` command was stuck (the user's own had
// been broken since 2026-10-18 by a half-finished Claude Code update).
const code = readFileSync(new URL('./claude-plan.mjs', import.meta.url), 'utf8');

describe('Claude (your plan) in Settings', () => {
  test('the row says Sign in, and nobody is sent to a terminal', () => {
    expect(SIGN_IN).toBe('Sign in');
    expect(code).toContain('linkButton(SIGN_IN');
    expect(code).not.toContain('In a terminal, run');
    expect(code).not.toContain("'Set up'");
    expect(code).toContain("'/api/claude-plan/sign-in'");
  });

  test('one box: the code Claude\'s page shows, or a token the person already has', () => {
    expect(CODE_LABEL).toBe('The page showed a code instead? Paste it here');
    expect(CODE_PLACEHOLDER).toContain('claude setup-token');
    expect(code).toContain("'/api/claude-plan/sign-in/code'");
    expect(code).toContain("input.type = 'password'");
  });

  test('each step in the words of Golaam\'s other sign-ins', () => {
    expect(signInWords({ status: 'waiting' })).toBe('Sign in to Claude in the browser tab that opened, and allow it. This page notices by itself when you are done.');
    expect(signInWords({ status: 'checking' })).toBe('Checking the code with Claude…');
    // 2026-12-16: the engine's restart after Approve took about two minutes under "(a few seconds)".
    expect(signInWords({ status: 'saving' })).toContain('a minute or two');
    expect(signInWords({ status: 'saving' })).not.toContain('few seconds');
    expect(signInWords({ status: 'done' })).toBeNull();
    expect(signInWords({ status: 'failed', message: 'Stopped waiting after 10 minutes. Press Sign in to try again.' })).toContain('10 minutes');
    expect(signInWords({ status: 'idle' })).toContain('Sign in');
  });

  test('the own-use note stays, word for word', () => {
    expect(code).toContain("For your own use only: Anthropic does not allow sharing a plan login.");
  });

  test('the box has its style', () => {
    const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    expect(css).toContain('.cp-codebox {');
  });
});
