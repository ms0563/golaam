import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { commandConfig, parseCommandFile } from './command-files.mjs';
import { engineConfig } from './engine-config.mjs';

const REAL = path.join(import.meta.dirname, '..', '..', 'commands');

describe("Golaam's ready-made commands (golaam/commands/*.md)", () => {
  test('the five, each with a description and an instruction', () => {
    const { command } = commandConfig(REAL);
    expect(Object.keys(command).sort()).toEqual(['brief', 'commit', 'commit-push-pr', 'security-review', 'summary']);
    for (const [name, c] of Object.entries(command)) {
      expect(c.description, name).toBeTruthy();
      expect(c.template.length, name).toBeGreaterThan(80);
      expect(c.template, name).toContain('$ARGUMENTS');
      expect(c.template, name).not.toMatch(/^---/);
    }
  });

  test('the safety lines stay: no push in /commit, no force-push, no file changes in /security-review', () => {
    const { command } = commandConfig(REAL);
    expect(command.commit.template).toMatch(/Never push/);
    expect(command['commit-push-pr'].template).toMatch(/Never force-push/);
    expect(command['security-review'].template).toMatch(/Do not change any file/);
  });

  test('a file: front matter for the description, the rest is the instruction', () => {
    expect(parseCommandFile('---\ndescription: Say hi\n---\nHello $ARGUMENTS\n')).toEqual({ description: 'Say hi', template: 'Hello $ARGUMENTS' });
    expect(parseCommandFile('Just text')).toEqual({ template: 'Just text' });
  });

  test('no folder: no commands', () => {
    expect(commandConfig(path.join(os.tmpdir(), 'no-such-golaam-commands'))).toEqual({});
  });

  test("they reach the engine with Golaam's other settings", async () => {
    const store = { token: async () => null };
    const content = await engineConfig({ repoRoot: path.join(import.meta.dirname, '..', '..', '..'), home: 'C:/h', url: () => 'http://x', token: 'tok', claudePlanStore: store }).extraConfig();
    expect(Object.keys(content.command ?? {})).toContain('commit');
  });
});

test('only .md files count', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-commands-'));
  try {
    fs.writeFileSync(path.join(dir, 'hello.md'), '---\ndescription: Hi\n---\nSay hi. $ARGUMENTS');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a command');
    expect(Object.keys(commandConfig(dir).command)).toEqual(['hello']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
