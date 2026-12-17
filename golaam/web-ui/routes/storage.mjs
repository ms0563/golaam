// ─────────────────────────────────────────────────────────────────────────────
// Storage: what is using the disk, and the few things safe to remove
// ─────────────────────────────────────────────────────────────────────────────
// Golaam accumulates. On the machine this was written for: 2.2 GB under
// ~/.golaam, of which 1.6 GB is Studio's working folders — one project alone
// held nine renders of the same video at ~28 MB each. Nothing anywhere said so,
// and nothing offered to clear it: the renders board clears its INDEX, never
// the files.
//
// Two lists, and the difference between them is the whole design:
//
//   GROUPS      everything, measured and named. Read-only. Even the parts that
//               must never be deleted appear here, because "what is using my
//               disk" is a question that deserves a complete answer.
//   REMOVABLE   a strict allow-list of shapes. A path that does not match one
//               is refused, whatever it is and whoever asked.
//
// Not removable, deliberately: the Python venv (Studio stops working without
// it, and it is 477 MB of reinstall), the transcripts (chats have their own
// delete, which also takes their subagent files), the job-search folder (the
// user's own documents), and the pictures (the gallery owns those).
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function createStorage({ configHome } = {}) {
  const home = () =>
    configHome ?? process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');

  /**
   * Bytes under a directory, walked once.
   *
   * Sizes rather than counts, and `withFileTypes` so each entry costs one stat
   * instead of two. Symlinks are NOT followed: a link into the user's home
   * would have this walking their whole disk to answer a question about
   * Golaam's folder.
   */
  async function sizeOf(dir) {
    let total = 0;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        total += await sizeOf(full);
      } else if (entry.isFile()) {
        try {
          total += (await fsp.stat(full)).size;
        } catch {
          // raced with a delete
        }
      }
    }
    return total;
  }

  async function sizeOfFile(file) {
    try {
      const stat = await fsp.stat(file);
      return stat.isFile() ? stat.size : 0;
    } catch {
      return 0;
    }
  }

  /**
   * A project's footage, and whether it could be fetched again.
   *
   * `.footage-seen` sits at the project root. It is a DE-DUPLICATION list —
   * footage.py reads it and filters those URLs OUT of the next search, so two
   * beats of one reel never get the same shot. It is not a manifest for
   * re-downloading, and reading it as one is a mistake this comment exists to
   * stop: deleting the clips and re-running /studio-short picks DIFFERENT
   * footage, because these are precisely the ones it now avoids.
   *
   * What it is good for here is evidence: its presence means the clips came
   * from a catalogue rather than from the user's own camera. The provenance
   * that survives deletion is the project's CREDITS.md, which lists every clip
   * a render used, with its source, videographer and page.
   *
   * Both are offered for removal. The first version of this panel refused all
   * footage on the grounds that deleting the source of a video you still have
   * is a bad trade. True of a seller's own product clips — and wrong about
   * 885 MB of leftovers from reels that are already rendered, where the
   * finished video is a separate folder that is not touched. What the user
   * needs is the distinction, not the refusal.
   */
  async function studioFootage() {
    const work = path.join(home(), 'studio', 'work');
    const items = [];
    let projects;
    try {
      projects = await fsp.readdir(work, { withFileTypes: true });
    } catch {
      return items;
    }
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      const dir = path.join(work, project.name, 'footage');
      const bytes = await sizeOf(dir);
      if (!bytes) continue;
      let stock = false;
      try {
        await fsp.stat(path.join(work, project.name, '.footage-seen'));
        stock = true;
      } catch {
        // no manifest — treat it as possibly the user's own
      }
      items.push({
        path: dir,
        label: `${project.name} / footage`,
        bytes,
        removable: true,
        note: stock
          ? 'downloaded stock clips, left over from building the video'
          : 'no download record — may be your own clips',
      });
    }
    items.sort((a, b) => b.bytes - a.bytes);
    return items;
  }

  /** One render output — the unit a person actually wants to throw away. */
  async function studioRenders() {
    const work = path.join(home(), 'studio', 'work');
    const items = [];
    let projects;
    try {
      projects = await fsp.readdir(work, { withFileTypes: true });
    } catch {
      return items;
    }
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      const rendersDir = path.join(work, project.name, 'renders');
      let renders;
      try {
        renders = await fsp.readdir(rendersDir, { withFileTypes: true });
      } catch {
        continue;               // a project that has not rendered anything
      }
      for (const render of renders) {
        if (!render.isDirectory()) continue;
        const full = path.join(rendersDir, render.name);
        items.push({
          path: full,
          label: `${project.name} / ${render.name}`,
          bytes: await sizeOf(full),
          removable: true,
        });
      }
    }
    items.sort((a, b) => b.bytes - a.bytes);
    return items;
  }

  /**
   * Everything, measured.
   *
   * Cached: this walks thousands of files and the panel is opened, closed and
   * reopened. 60s is long enough to make reopening free and short enough that
   * a delete you just made is reflected — and a delete clears the cache anyway.
   */
  let cache = null;
  const CACHE_TTL_MS = 60_000;

  async function scanStorage({ force = false } = {}) {
    if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.payload;

    const h = home();
    const renders = await studioRenders();
    const footage = await studioFootage();
    const rendersBytes = renders.reduce((sum, r) => sum + r.bytes, 0);
    const workBytes = await sizeOf(path.join(h, 'studio', 'work'));

    const groups = [
      {
        id: 'studio-renders',
        label: 'Studio renders',
        bytes: rendersBytes,
        hint: 'Finished videos. Each one is a separate take — several of the same project add up fast.',
        items: renders,
      },
      {
        id: 'studio-sources',
        label: 'Studio footage',
        // What is left of the working folders once the renders are counted:
        // the clips a render was made FROM, plus the odd script and credits
        // file. Measured as the remainder rather than as the footage folders,
        // so anything else a project holds is still counted somewhere.
        bytes: Math.max(workBytes - rendersBytes, 0),
        hint:
          'Leftover clips from making the videos, downloaded from Pexels and ' +
          'kept in the project folder afterwards. The finished videos are ' +
          'separate and are not affected. Each render lists every clip it used ' +
          'in the project CREDITS.md, so a clip can be found again if it is ' +
          'ever needed. A project with no download record may hold your own ' +
          'clips, and its row says so.',
        items: footage,
      },
      {
        id: 'studio-venv',
        label: 'Studio tools (Python)',
        bytes: await sizeOf(path.join(h, 'studio', 'venv')),
        hint: 'What Studio needs to run. Removing it means reinstalling before the next video.',
      },
      {
        id: 'chats',
        label: 'Conversations',
        bytes: await sizeOf(path.join(h, 'projects')),
        hint: 'Delete these one at a time from Chats, or with /chats rm. Old ones are swept after 30 days.',
      },
      {
        id: 'job-search',
        label: 'Job search',
        bytes: await sizeOf(path.join(h, 'job-search')),
        hint: 'Your profile, applications and reports. Yours, so nothing here removes them.',
      },
      {
        id: 'made',
        label: 'Pictures, video and speech',
        bytes:
          (await sizeOf(path.join(h, 'pictures'))) +
          (await sizeOf(path.join(h, 'videos'))) +
          (await sizeOf(path.join(h, 'audio'))),
        hint: 'What Golaam made in chat. Remove these from Made, beside New chat.',
      },
      {
        id: 'caches',
        label: 'Caches and logs',
        // Everything here is rebuilt on demand, which is what makes it the one
        // group safe to clear wholesale.
        bytes:
          (await sizeOf(path.join(h, 'studio', 'footage-cache'))) +
          (await sizeOf(path.join(h, 'studio', 'voice-cache'))) +
          (await sizeOf(path.join(h, 'debug'))) +
          (await sizeOf(path.join(h, 'file-history'))) +
          (await sizeOf(path.join(h, 'telemetry'))),
        hint: 'Stock footage already fetched, narration already spoken, debug logs and file backups. All rebuilt when needed.',
        items: [
          { path: path.join(h, 'studio', 'footage-cache'), label: 'Stock footage cache', bytes: await sizeOf(path.join(h, 'studio', 'footage-cache')), removable: true },
          { path: path.join(h, 'studio', 'voice-cache'), label: 'Narration cache', bytes: await sizeOf(path.join(h, 'studio', 'voice-cache')), removable: true },
          { path: path.join(h, 'debug'), label: 'Debug logs', bytes: await sizeOf(path.join(h, 'debug')), removable: true },
          { path: path.join(h, 'file-history'), label: 'File backups', bytes: await sizeOf(path.join(h, 'file-history')), removable: true },
        ],
      },
      {
        id: 'plugins',
        label: 'Plugins',
        bytes: await sizeOf(path.join(h, 'plugins')),
        hint: 'Installed plugins and their files.',
      },
      {
        id: 'other',
        label: 'Settings and small files',
        bytes:
          (await sizeOf(path.join(h, 'backups'))) +
          (await sizeOf(path.join(h, 'session-env'))) +
          (await sizeOf(path.join(h, 'entertainment'))) +
          (await sizeOf(path.join(h, 'tasks'))) +
          (await sizeOf(path.join(h, 'reach'))) +
          (await sizeOf(path.join(h, 'play'))) +
          (await sizeOfFile(path.join(h, 'history.jsonl'))),
        hint: 'Config, command history and per-feature state.',
      },
    ];

    const payload = {
      home: h,
      total: groups.reduce((sum, g) => sum + g.bytes, 0),
      groups: groups.filter(g => g.bytes > 0 || g.items?.length),
    };
    cache = { at: Date.now(), payload };
    return payload;
  }

  /** Separator-anchored, so `work-old` is not inside `work`. */
  function isInside(abs, root) {
    return abs === root || abs.startsWith(root + path.sep);
  }

  /**
   * The only shapes this will remove.
   *
   * A list of predicates rather than a list of paths: a render folder's name is
   * whatever the user called it, so the RULE is "a directory two levels under
   * studio/work named inside a `renders` folder", not an enumeration.
   */
  function isRemovable(abs) {
    const h = home();
    const work = path.join(h, 'studio', 'work');
    if (isInside(abs, work)) {
      // .../studio/work/<project>/renders/<name>, and nothing shallower: the
      // project folder itself holds the footage a render was made from.
      const rest = path.relative(work, abs).split(path.sep);
      // One render: .../<project>/renders/<name>
      if (rest.length === 3 && rest[1] === 'renders' && Boolean(rest[2])) return true;
      // A project's footage: .../<project>/footage — and ONLY that folder, so
      // the project itself, its renders and its CREDITS.md are untouched.
      return rest.length === 2 && rest[1] === 'footage';
    }
    return [
      path.join(h, 'studio', 'footage-cache'),
      path.join(h, 'studio', 'voice-cache'),
      path.join(h, 'debug'),
      path.join(h, 'file-history'),
    ].some(allowed => abs === allowed);
  }

  /**
   * Remove one thing, or refuse.
   *
   * Refusing is the common case by design. Everything about this function is
   * arranged so that a path which is not obviously safe is turned down rather
   * than reasoned about.
   */
  async function removeStorageItem(raw) {
    if (!raw || typeof raw !== 'string') return { removed: false, note: 'path required' };
    const abs = path.resolve(raw);
    if (!isRemovable(abs)) return { removed: false, note: 'not something this panel may remove' };

    let bytes = 0;
    try {
      bytes = await sizeOf(abs);
    } catch {
      // measured for the report only; a failure here must not stop the removal
    }
    try {
      await fsp.rm(abs, { recursive: true, force: true });
    } catch (error) {
      return { removed: false, note: error?.message ?? 'could not remove it' };
    }
    cache = null;               // the numbers just changed
    return { removed: true, bytes, note: null };
  }

  return { scanStorage, removeStorageItem, __isRemovable: isRemovable };
}
