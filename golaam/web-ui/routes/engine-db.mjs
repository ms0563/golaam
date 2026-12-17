// ─────────────────────────────────────────────────────────────────────────────
// The engine's database after a chat is erased: its log folded in and emptied
// ─────────────────────────────────────────────────────────────────────────────
// Board "One Golaam" step 3 (off the record: "deleted, with every copy").
// Measured live 2026-10-23: after OpenCode deleted a chat, its words were still
// in the engine's SQLite files: in the freed pages of <name>.db and in the log
// beside it (<name>.db-wal, write-ahead), until something wrote over them.
// The engine runs with SQLite's secure_delete (OPENCODE_SECURE_DELETE,
// routes/opencode.mjs; packages/core database.ts, UPSTREAM-EDITS.md): a delete
// writes zeros where the content was. This finishes it: a checkpoint that
// copies the log into the database and truncates the log to nothing, so the
// older copies the log held are gone too. Run from this server with its own
// SQLite (Node's node:sqlite, or Bun's), beside the engine's open connection,
// as SQLite allows; a checkpoint the engine is busy for is tried again.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

/** The engine's database files in golaam-next's home (routes/opencode.mjs openCodeFolders). */
export function engineDatabases(home) {
  const dir = path.join(home, 'opencode', 'data', 'opencode');
  try {
    return fs.readdirSync(dir).filter(f => f.endsWith('.db')).map(f => path.join(dir, f));
  } catch {
    return [];
  }
}

async function openSqlite(file) {
  if (process.versions.bun) {
    const { Database } = await import('bun:sqlite');
    const db = new Database(file);
    return { get: q => db.query(q).get(), close: () => db.close() };
  }
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file);
  return { get: q => db.prepare(q).get(), close: () => db.close() };
}

/**
 * Each database's log copied in and truncated (wal_checkpoint TRUNCATE). True
 * when every one finished; a busy one is tried `tries` times, a moment apart.
 */
export async function checkpointEngineDatabases(home, { tries = 4, open = openSqlite, pause = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let all = true;
  for (const file of engineDatabases(home)) {
    let done = false;
    for (let i = 0; i < tries && !done; i++) {
      if (i) await pause(500);
      let db = null;
      try {
        db = await open(file);
        db.get('PRAGMA busy_timeout = 5000');
        done = db.get('PRAGMA wal_checkpoint(TRUNCATE)')?.busy === 0;
      } catch {
        done = false;
      } finally {
        try { db?.close(); } catch { /* closed */ }
      }
    }
    all &&= done;
  }
  return all;
}
