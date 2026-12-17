import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkpointEngineDatabases, engineDatabases } from './engine-db.mjs';

// Board "One Golaam", step 3: a chat erased leaves no readable bytes in the engine's
// SQLite files. A real SQLite file in a throwaway home, set up as the engine's is
// (WAL, secure_delete on), held open by a second connection as the engine holds it.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-edb-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const holds = (file, word) => fs.existsSync(file) && fs.readFileSync(file).includes(Buffer.from(word));

describe("the engine's database after an erase", () => {
  test('secure delete, then the log folded in and truncated: no byte of the chat left', async () => {
    const home = path.join(ROOT, 'h1');
    const dir = path.join(home, 'opencode', 'data', 'opencode');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'opencode-local.db');
    const engine = new Database(file);
    engine.run('PRAGMA journal_mode = WAL');
    engine.run('PRAGMA secure_delete = ON');
    engine.run('PRAGMA wal_autocheckpoint = 0');
    engine.run('CREATE TABLE part (id TEXT PRIMARY KEY, data TEXT)');
    engine.run("INSERT INTO part VALUES ('a', 'kept chat words'), ('b', 'QUOKKASECRET a private worry')");
    engine.run('PRAGMA wal_checkpoint(PASSIVE)');
    engine.run("DELETE FROM part WHERE id = 'b'");
    // As measured live: deleted, yet the log still holds the words.
    expect(holds(`${file}-wal`, 'QUOKKASECRET')).toBe(true);
    expect(engineDatabases(home)).toEqual([file]);
    expect(await checkpointEngineDatabases(home)).toBe(true);
    expect(holds(file, 'QUOKKASECRET')).toBe(false);
    expect(holds(`${file}-wal`, 'QUOKKASECRET')).toBe(false);
    // The engine's connection still works, and what was kept is still there.
    expect(engine.query("SELECT data FROM part WHERE id = 'a'").get()).toEqual({ data: 'kept chat words' });
    engine.close();
  });

  test('no engine database yet: nothing to do; a busy one is tried again, then said', async () => {
    expect(await checkpointEngineDatabases(path.join(ROOT, 'none'))).toBe(true);
    const home = path.join(ROOT, 'h2');
    fs.mkdirSync(path.join(home, 'opencode', 'data', 'opencode'), { recursive: true });
    fs.writeFileSync(path.join(home, 'opencode', 'data', 'opencode', 'x.db'), '');
    let opened = 0;
    const busy = async () => { opened++; return { get: q => (/checkpoint/.test(q) ? { busy: 1 } : {}), close() {} }; };
    expect(await checkpointEngineDatabases(home, { open: busy, pause: async () => {} })).toBe(false);
    expect(opened).toBe(4);
  });
});
