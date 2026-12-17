#!/usr/bin/env bun
// ─────────────────────────────────────────────────────────────────────────────
// The worker for one research run: `bun research-run.mjs <job folder> <topic> [--rounds n] [--engine e] [--depth quick|proper]`
// ─────────────────────────────────────────────────────────────────────────────
// Started detached by src/commands/research/researchJob.ts (startResearchJob),
// so it outlives the page. The folder is the only shared state: this writes the
// run's progress, then its report or its error, into it.
//
// The pipeline is the old Golaam's (src/commands/research/ResearchOrchestrator.ts).
// Its model calls go through OpenCode, started here as every worker starts it
// (worker-engine.mjs): each one engine.talk, a single text-only call on the
// model the user last chatted with, in a session deleted afterwards. A run
// asks the user nothing (talk calls have no tools to ask about).
// ─────────────────────────────────────────────────────────────────────────────
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { canSwitch, causeText, classify, createFallback } from './routes/fallback.mjs';

const root = process.env.GOLAAM_PROJECT_ROOT ?? path.resolve(import.meta.dir, '..');
const repoRoot = path.resolve(root, '..');

/** The stages the live card (live.json) is made of. */
export const LIVE_STAGES = ['round', 'source', 'asked', 'outline', 'section'];

/** A progress line for the folder, from one of the pipeline's stages. */
export function describe(p) {
  switch (p.stage) {
    case 'planning':
      return 'planning searches';
    case 'searching':
      return p.total
        ? `searching ${p.index ?? 0} of ${p.total}${p.query ? ` — ${p.query}` : ''}`
        : 'searching';
    case 'reading':
      return p.total ? `reading ${p.index ?? 0} of ${p.total}` : 'reading sources';
    case 'deciding':
      return 'checking what is still missing';
    case 'asked':
      return `looking at what you asked: ${p.text ?? ''}`;
    // A paper draft (board "Paper draft").
    case 'outline':
      return 'the outline is ready, waiting for you';
    case 'section':
      return p.state === 'writing' ? `writing section ${p.n} of ${p.of} — ${p.title}` : '';
    // A road (board "Applications", 3.1, step 2c).
    case 'road': {
      const n = p.road?.steps?.length ?? 0;
      return `the road is laid out: ${n} step${n === 1 ? '' : 's'}`;
    }
    // Options (board "Applications", 3.1, step 4).
    case 'options': {
      const n = p.options?.cards?.length ?? 0;
      return `${n} option${n === 1 ? '' : 's'} found, each checked`;
    }
    // People to write to (board "Prepare", 3).
    case 'people': {
      const n = p.people?.people?.length ?? 0;
      return `${n} ${n === 1 ? 'person' : 'people'} found, from their own papers`;
    }
    // The live card's own events (live.json), not lines of the progress.
    case 'round':
    case 'source':
      return '';
    case 'noting':
      return `weighing sources ${p.index ?? 0} of ${p.total ?? 0}`;
    case 'synthesizing':
      return 'writing the report';
    case 'warning':
      return `warning: ${p.message ?? ''}`;
    default:
      return p.stage ?? '';
  }
}

/**
 * A file of theirs as text (board "Research with your own sources"), with the
 * chat's own document reader (plugins/documents.mjs): a PDF page by page;
 * Word, PowerPoint, Excel; plain text as it is. One it cannot read says why.
 */
export async function ownText(file) {
  const fsp = await import('node:fs/promises');
  const ext = path.extname(file).toLowerCase();
  const name = path.basename(file);
  try {
    if (['.txt', '.md', '.markdown', '.csv'].includes(ext)) return await fsp.readFile(file, 'utf8');
    const { officeText, pdfText } = await import('../plugins/documents.mjs');
    if (ext === '.pdf') return (await pdfText(new Uint8Array(await fsp.readFile(file)))).text;
    if (['.docx', '.pptx', '.xlsx'].includes(ext)) return officeText(new Uint8Array(await fsp.readFile(file)), ext);
    return `[${name}: Golaam cannot read this kind of file.]`;
  } catch (error) {
    return `[${name} cannot be read: ${String(error?.message ?? error).slice(0, 160)}]`;
  }
}

/** The folder, the topic and the options: --rounds / --engine / --depth may follow the topic, however many words it runs to. */
/**
 * The worker's OpenCode env. Its engine only makes one-off calls (engine.talk: plan, notes, decide,
 * write), never a chat, so it never summarises: a write-up larger than a model's chat budget (ChatGPT
 * Web's Luna, ~28,000 tokens) was answered, then summarised and "continued", and the continuation came
 * back instead of the road (found live 2026-10-20, step 3). A background task's engine (task-run.mjs)
 * runs real chats and keeps OpenCode's summaries.
 */
export function workerEnv(base, root, home) {
  return { ...base, GOLAAM_PROJECT_ROOT: root, GOLAAM_CONFIG_DIR: home, OPENCODE_DISABLE_AUTOCOMPACT: '1' };
}

/**
 * How many tokens a model takes in, from the engine's own list (OpenCode's GET /provider): its input
 * limit, else its context less the answer's room (what OpenCode itself holds before it would summarise).
 * A write-up is fitted to it (ResearchOrchestrator fitSources): ChatGPT Free refused a road's 30,324-token
 * write-up (found live 2026-10-20). Not known, no limit.
 */
export function inputBudgetOf(catalog, provider, model) {
  const limit = (Array.isArray(catalog?.all) ? catalog.all : []).find(p => p?.id === provider)?.models?.[model]?.limit;
  const budget = Number(limit?.input) || (Number(limit?.context) || 0) - (Number(limit?.output) || 0);
  return budget > 0 ? budget : undefined;
}

/**
 * A run's model calls, through the user's fallbacks (routes/fallback.mjs, as a task's and the phone's
 * turns go): when the model cannot answer (refused, out of credit, a key refused, busy, down,
 * unreachable: classify's switchable kinds, after OpenCode's own retries), the first listed fallback not
 * resting answers instead, said once in Activity; the one that failed rests on the bench, so the rest of
 * the run goes straight to the one that answers. With none left, `onGone(why)` stops the run at once:
 * found live 2026-10-20 (step 3), a road on a refused model, or on a key with no free quota, still
 * searched and read for minutes, every call failing. A call failing for any other reason (an empty
 * answer, one that cannot be read) is passed on as before; the engine copes with those.
 *   talk({ provider, model, system, message, signal }) → text   (engine.talk)
 */
export function modelAsk({ talk, fallback, pick, names = async id => id, note = () => {}, onGone = () => {} }) {
  const key = m => fallback.key(m);
  const candidates = () => [pick, ...fallback.backups()].filter((m, i, all) => m.provider && all.findIndex(o => key(o) === key(m)) === i);
  let answering = null;
  return {
    async ask(system, message, signal) {
      let last = null;
      for (const m of candidates()) {
        if (fallback.benchedUntil(m)) continue;
        try {
          const text = await talk({ provider: m.provider, model: m.model, system, message, signal });
          if (key(m) !== key(pick) && answering !== key(m) && last) {
            note(`${last.cause.replace(/[.:]\s*$/, '')}. So ${(await names(m.provider)) || m.provider} · ${m.model} answers for the rest of this run.`);
          }
          answering = key(m);
          return text;
        } catch (err) {
          const cls = classify({ name: 'UnknownError', data: { message: String(err?.message ?? err) } });
          if (signal?.aborted || !canSwitch(cls.kind)) throw err;
          fallback.benchModel(m, cls);
          last = { err, cause: causeText(cls, (await names(m.provider)) || m.provider) };
        }
      }
      if (!last) last = { err: new Error('Every model it could use is resting after failing.'), cause: 'Every model it could use is resting after failing.' };
      onGone(`${last.cause} Nothing more was searched: pick another model, or list a fallback in Settings › Accounts & models › Fallbacks.`);
      throw last.err;
    },
  };
}

export function parseArgs(argv) {
  const [dir, ...rest] = argv;
  let maxRounds;
  let engine;
  let depth;
  let kind;
  let style;
  // How it is narrowed (board "Narrow a research").
  const narrow = {};
  const words = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--rounds' && rest[i + 1]) { maxRounds = Number(rest[++i]); continue; }
    if (rest[i] === '--engine' && rest[i + 1]) { engine = rest[++i]; continue; }
    if (rest[i] === '--depth' && rest[i + 1]) { depth = rest[++i]; continue; }
    if (rest[i] === '--last-year') { narrow.lastYear = true; continue; }
    if (rest[i] === '--academic') { narrow.academic = true; continue; }
    if (rest[i] === '--place' && rest[i + 1]) { narrow.place = rest[++i]; continue; }
    // A literature review and its reference style (board "Literature review").
    if (rest[i] === '--kind' && rest[i + 1]) { kind = rest[++i]; continue; }
    if (rest[i] === '--style' && rest[i + 1]) { style = rest[++i]; continue; }
    words.push(rest[i]);
  }
  return { dir, topic: words.join(' ').trim(), maxRounds, engine, depth, ...(Object.keys(narrow).length ? { narrow } : {}), ...(kind ? { kind } : {}), ...(style ? { style } : {}) };
}

/** Their own sources as job.json keeps them: files first, then links. */
function ownSources(dir) {
  try {
    const own = JSON.parse(readFileSync(path.join(dir, 'job.json'), 'utf8')).own;
    return [
      ...(own?.files ?? []).map(f => ({ kind: 'file', name: f.name, path: f.path })),
      ...(own?.links ?? []).map(url => ({ kind: 'link', url })),
    ];
  } catch {
    return [];
  }
}

async function main() {
  const { dir, topic, maxRounds, engine: searchEngine, depth, narrow, kind, style } = parseArgs(process.argv.slice(2));
  if (!dir || !topic) throw new Error('usage: research-run.mjs <jobDir> <topic> [--rounds n] [--engine e] [--depth quick|proper]');

  const { getConfigHomeDir } = await import('../engines/home.ts');
  const { ResearchOrchestrator } = await import('../src/commands/research/ResearchOrchestrator.ts');
  const { appendProgress, applyLive, deeperOf, finishJob, noteJobModel, pickOf, previousOptionNames, readSteer, roadOf, stopJob, updateOf, writeLive } = await import('../src/commands/research/researchJob.ts');
  const { markNew } = await import('../src/commands/research/options.ts');
  const { runsOnFor, startWorkerEngine } = await import('./worker-engine.mjs');

  const home = getConfigHomeDir();
  const env = workerEnv(process.env, root, home);
  const engineLog = [];
  const worker = await startWorkerEngine({
    repoRoot,
    home,
    env,
    directory: () => dir,
    log: line => { engineLog.push(String(line)); if (engineLog.length > 40) engineLog.shift(); },
    // Talk calls have no tools, so nothing asks; were something to, it is refused.
    ask: async () => ({ behavior: 'deny', message: 'A research run asks nothing.' }),
  });
  try {
    // The model last chatted with; before any chat, the one picked on the page when it was started (job.json).
    const { provider, model } = runsOnFor(home, null, process.env, pickOf(dir));
    if (provider && model) noteJobModel(dir, `${provider}/${model}`);
    const inputBudget = provider && model ? inputBudgetOf(await worker.engine.catalog().catch(() => null), provider, model) : undefined;
    // Nothing cancels this from outside: the job directory is the contract.
    const controller = new AbortController();
    // A model that cannot answer: the user's fallbacks, else the run stops at once with why (modelAsk).
    let gone = null;
    const talk = a => worker.engine.talk({ cwd: dir, ...a });
    const providerName = async id => (await worker.engine.providers().catch(() => [])).find(p => p.id === id)?.name ?? id;
    const calls = provider && model
      ? modelAsk({ talk, fallback: createFallback({ home }), pick: { provider, model }, names: providerName, note: line => appendProgress(dir, `warning: ${line}`), onGone: why => { gone ??= why; controller.abort(); } })
      : { ask: (system, message, signal) => talk({ system, message, signal }) };
    const orchestrator = new ResearchOrchestrator(controller.signal, {
      ...(Number.isFinite(maxRounds) ? { maxRounds } : {}),
      ...(searchEngine ? { engine: searchEngine } : {}),
      ...(depth ? { depth } : {}),
      ...(narrow ? { narrow } : {}),
      ...(kind ? { kind } : {}),
      ...(style ? { style } : {}),
      // Digging deeper into a section of an earlier report (board "After a research is done"): from job.json.
      ...(deeperOf(dir) ? { deeper: deeperOf(dir) } : {}),
      // An update of an earlier report (board "After a research is done"): from job.json.
      ...(updateOf(dir) ? { update: updateOf(dir) } : {}),
      // A road (board "Applications", 3.1, step 2c): what the box understood and the profile, from job.json.
      ...(roadOf(dir) ? { road: roadOf(dir) } : {}),
      // What the model takes in, so a write-up fits it (found live: ChatGPT Free's 28,000 tokens).
      ...(inputBudget ? { inputBudget } : {}),
      // How the person steers it (board "Steer a research run"): the notes in its folder, read between steps.
      steer: () => readSteer(dir),
      // Their own links and files (board "Research with your own sources"): copied into its folder at the start.
      own: ownSources(dir),
      readFile: ownText,
      ask: (system, user, signal) => calls.ask(system, user, signal),
    });
    // Stop (board "Steer a research run", T2a): whatever is under way is cut
    // short (a page being read, a model call), and the run ends with no report.
    let stopped = false;
    const watchStop = setInterval(() => {
      if (!stopped && readSteer(dir).stop) {
        stopped = true;
        controller.abort();
      }
    }, 1000);
    // The live card (board "Research live card"): the round and each source, kept in live.json.
    let live;
    let report;
    try {
      report = await orchestrator.run(topic, p => {
        const line = describe(p);
        if (line) appendProgress(dir, line);
        // An update's outcome, for its schedule: quiet when nothing is new (A2a).
        if (p.stage === 'update') writeFileSync(path.join(dir, 'update.json'), JSON.stringify({ nothingNew: p.nothingNew, line: p.line }));
        // A road's steps (board "Applications", 3.1, step 2c), every quote already checked against its page.
        if (p.stage === 'road') writeFileSync(path.join(dir, 'road.json'), JSON.stringify(p.road, null, 2));
        // People to write to (board "Prepare", 3): who, their papers confirmed, their page on their institution's site.
        if (p.stage === 'people') writeFileSync(path.join(dir, 'people.json'), JSON.stringify(p.people, null, 2));
        // Options (step 4): the cards, every check already done (options.ts). Kept looking (4e): each card
        // marked new or not against the earlier search, by Golaam's code; the schedule hears only of new ones.
        if (p.stage === 'options') {
          const previous = previousOptionNames(dir);
          const options = previous ? markNew(p.options, previous.names, previous.since) : p.options;
          writeFileSync(path.join(dir, 'options.json'), JSON.stringify(options, null, 2));
          if (previous) writeFileSync(path.join(dir, 'update.json'), JSON.stringify({ nothingNew: options.update.fresh === 0, line: options.update.line }));
        }
        if (LIVE_STAGES.includes(p.stage)) {
          live = applyLive(live, p);
          writeLive(dir, live);
        }
      });
    } catch (error) {
      if (gone) throw new Error(gone);
      if (!stopped && !readSteer(dir).stop) throw error;
    } finally {
      clearInterval(watchStop);
    }
    // Stopped because no model could answer: failed, with why, never a report of nothing.
    if (gone) throw new Error(gone);
    if (stopped || readSteer(dir).stop) {
      appendProgress(dir, 'stopped (you asked)');
      stopJob(dir);
      return;
    }
    finishJob(dir, report);
  } finally {
    worker.close();
  }
}

if (import.meta.main) {
  main().then(() => process.exit(0), async error => {
    const message = String(error?.message ?? error);
    // The reason belongs in the folder. A detached run has no terminal, and a
    // job that just stops is indistinguishable from one that was killed.
    const dir = process.argv[2];
    if (dir) {
      try {
        const { failJob } = await import('../src/commands/research/researchJob.ts');
        failJob(dir, message);
      } catch {
        /* the folder may be gone; nothing more to do */
      }
    }
    process.stderr.write(`research-run: ${message}\n`);
    process.exit(1);
  });
}
