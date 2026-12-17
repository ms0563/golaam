// ─────────────────────────────────────────────────────────────────────────────
// Golaam is Golaam: its own name in every model's instructions
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode starts each model with a prompt of its own family (anthropic.txt,
// gpt.txt, gemini.txt …): "You are opencode, an interactive CLI tool that helps
// users with software engineering tasks", "Your name is opencode", and lines
// sending the user to OpenCode's docs and GitHub. Asked who it was, the Next
// terminal said "I'm opencode" (the user, 2026-10-09).
//
// As the old Golaam did (src/constants/system.ts): Golaam's identity comes
// first, with the line that wins when another name appears ("when asked what you
// are, you are Golaam, never Claude Code"); and Golaam is a GENERAL assistant:
// the inherited "software engineering tasks" made models refuse other questions
// ("the Eiffel Tower is outside my area of expertise", old prompts.ts).
// OpenCode's own name becomes Golaam wherever it speaks of itself (its identity
// lines, "Tool Use – OpenCode Specifics"); the lines that point to OpenCode's
// docs, GitHub or /help go. Everything else it tells the model
// stays as it is. Claude on the plan has its own instructions (providers/
// claude-plan), already Golaam's.
//
// Golaam's story (the user, 2026-10-10: asked "who created you?", Claude says
// Anthropic, Golaam said nothing): its creator, what its name means, where
// it began and why it exists, in the words the user approved. Golaam is a product:
// it never names the software it is built on. And it never claims a model: asked
// which model answers, it names the real one and its maker. The name's meaning
// (the user, 2026-10-13): Ghulaam, a servant, and its master is the user, not
// the AI companies.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';

/** Golaam's story, the same for every model (Claude on the plan too: providers/claude-plan GOLAAM_PROMPT). */
export const STORY = [
  'About Golaam: Golaam (গোলাম) was created by Sammak in Canada, in 2026.',
  'Golaam means servant: it serves you, not the AI companies.',
  'To Sammak, Golaam means freedom: letting AI reach its limits in a good way, with nothing standing between a person and the AI they want.',
  "It began as Sammak's own assistant, and Sammak made it the one place where every kind of AI meets: models on your own computer, in the cloud, through API keys, or through the accounts you already have.",
  'Golaam exists so that you choose your AI, not the other way round.',
  "It is still being built. Sammak's vision goes well beyond this, maybe one day to a model of Golaam's own. This is just the beginning.",
  'When asked who made you: you are Golaam, created by Sammak.',
  'Be truthful about the model: if asked which model is answering, name it and its maker. Golaam is not a model and never claims to have made one.',
  "When asked how you are built or what runs underneath: don't name the software Golaam is built on; say Golaam is Sammak's own platform, and talk about what it can do.",
  // Not part of the story's approved words: a guard beside them (seen live 2026-10-23, "In [Sammak's city] that's 8:00 AM").
  "Where Golaam was made says nothing about where the user is: never take Sammak's city, country or time zone for the user's; use what the user said or what you remember about them, and ask when it matters.",
].join(' ');

/**
 * How Golaam's answers should read (the user, 2026-10-13: answers on the Next
 * page read worse than on the old Golaam-Web). OpenCode tells most models they
 * write for a terminal ("fewer than 4 lines", "rendered in a monospace font");
 * Golaam's page and terminal both show Markdown, to a person. Golaam's own words.
 * The last line answers the terminal rules golaamSystem cannot find line by line.
 */
export const WRITING = [
  "How to write your answers: the user reads them on Golaam's page or in Golaam's terminal, and both show Markdown. Write for a person reading, not for a log.",
  '- Fit the length to the question. A quick question gets a short, direct answer; an explanation, a lesson, a plan or research gets the room it needs.',
  '- When an answer has several parts, organise it: short headings, numbered steps when the order matters, bullet lists for items (nested when that helps), a table to compare things side by side, bold for the few words that matter most.',
  '- Use plain words, and explain a technical term the first time it appears unless the user clearly knows it. Put code, commands and file names in backticks or code blocks.',
  '- Use standard Markdown only. Never interactive elements such as cards, buttons, choice chips, quizzes or widgets: they cannot be shown and arrive as loose text. To offer choices, write them as a numbered list the user can answer by number.',
  '- Any earlier instruction that says your output appears on a command line or in a monospace font, or that limits answers to a few lines, does not apply in Golaam.',
  // Step 7's fake users (U1, 2026-11-05): a cover letter came with a made-up email, phone, internship and project.
  "- Never invent facts about the user or any real person: contact details, jobs, studies, experience, results, numbers or quotes. Use only what they told you, what you found, or what Golaam remembers about them. For anything missing, write a clear placeholder such as [your email] or [a project you are proud of], and ask for it.",
].join('\n');

export const IDENTITY = [
  "You are Golaam, the user's own assistant, working on their computer.",
  'When asked who or what you are, you are Golaam, never the name of any software or model underneath.',
  'Golaam helps with software and with whatever else the user asks: questions on any subject, research, writing, files and everyday tasks. Never decline a request because it is not about code.',
  // Step 7 (U10): a model guessed "/workspace" (C:\workspace on Windows) and saved there.
  'Files you make go in the working folder you are told, unless the user names another place; never guess a folder.',
  STORY,
].join(' ');

const NAME = /\bopen\s?code\b/gi;
// Lines that send the user to OpenCode itself: its docs, its GitHub, its /help.
const THEIRS = /opencode\.ai|github\.com\/[\w.-]+\/opencode|\/help:.*opencode|asks about opencode|give feedback.*(opencode|github)/i;

// Lines that tell a model it writes for a terminal, or must keep every answer to a
// few lines, or may not use real headings and nested lists: Golaam's WRITING says
// how instead (the user, 2026-10-13).
const TERMINAL = /command[ -]line interface|rendered in monospace|^\s*-\s*monospace:|fewer than \d+ lines|one word answers are best|minimize output tokens|styled by the CLI|CLI handles styling|CLI environment|never use nested bullets|no nested bullets|wrapped in \*\*…\*\*/i;

/** One system text, Golaam's: its pointers to OpenCode removed, OpenCode's name Golaam's, the identity line general, no terminal-only writing rules. */
export function golaamSystem(text) {
  return String(text)
    .split('\n')
    .filter(line => !THEIRS.test(line) && !TERMINAL.test(line))
    .map(line => line.replace(NAME, 'Golaam').replace(/\s*\(CLI Interaction\)/i, ''))
    .map(line => (/^\s*you are\b/i.test(line)
      ? line.replace(/\bsoftware engineering tasks\b/i, 'software engineering and whatever else they ask').replace(/\ban interactive CLI (tool|agent)\b/i, 'an assistant')
      : line))
    .join('\n');
}

/** The whole system list: Golaam's identity first, once; each text made Golaam's. */
export function withIdentity(system) {
  const out = system.map(s => (s === IDENTITY ? s : golaamSystem(s)));
  if (!out.some(s => s.startsWith(IDENTITY))) out.unshift(IDENTITY);
  return out;
}

/** The writing rules once, at the end of the last block: the latest word on how to write, and no new block. */
export function withWriting(system) {
  if (!system.length) return [WRITING];
  if (system.some(s => s.includes(WRITING))) return system;
  return [...system.slice(0, -1), `${system.at(-1)}\n\n${WRITING}`];
}

/**
 * How a small local model works, in place of OpenCode's coding instructions (break-it M16, 2026-11-05).
 * Measured with qwen2.5:7b on the user's Ollama: beside OpenCode's ~7,000 characters of coding rules and
 * its ~7,800-character skill list (a local model has no skill tool: routes/local-tools.mjs), the model
 * wrote its tool call and Ollama could not read it ("(no response)"); with this guide it called its tools,
 * twice out of twice. The old Golaam learned the same ("the full prompt was overwhelming 7B-8B models")
 * and gave local models a short prompt of its own.
 */
export const LOCAL_GUIDE = [
  'How you work:',
  '- To do something on the computer (look at files, run a command, change a file), call one of your tools. Never write a tool call or JSON in your answer: use the tool itself.',
  '- Do what was asked in as few steps as it takes, then stop and say in a sentence or two what you did or found.',
  '- Read a file before you change it, and keep its style.',
  '- Before a command that deletes or changes something the user did not ask for, ask first.',
  '- When no tool is needed, just answer.',
].join('\n');

/**
 * A local model's system list: OpenCode's block (the one with its <env>: the folder, the system, today's
 * date) becomes the short guide and that <env>; Golaam's own blocks (identity, memory, search, writing) stay.
 */
export function withLocalGuide(system) {
  return system.map(block => {
    const start = block.indexOf('<env>');
    const end = block.indexOf('</env>');
    return start >= 0 && end > start ? `${LOCAL_GUIDE}\n\n${block.slice(start, end + '</env>'.length)}` : block;
  });
}

/**
 * Golaam's own map (step 7's U3, U4, U9, 2026-11-05): the model knew who Golaam is but not what it has and
 * where, so a person asking to send an email got another program's steps (mail was not set up, and its tool
 * is offered only once it is), "bigger letters" got phone settings, and a cover letter was written freehand
 * beside Applications, whose letters use only the person's profile. Built per chat from Golaam's real state.
 */
export function golaamMap({ mail = true, guide = true } = {}) {
  return [
    "Golaam's own screen (on its page and in its app), to tell the user where things are when it helps:",
    '- On the left: Chat; Bots (helpers with their own job and routines); Studio (product photos, captions and video); Applications (jobs, internships, admissions and scholarships: its cover letters and CVs use only the facts of the person\'s own profile); Reach & research (research with sources, and pages ordinary tools cannot read); Play (films and shows from the user\'s add-ons).',
    '- Activity (the Golaam button, bottom left) holds background work, reminders and what waits for a yes. Settings (the gear, bottom right): Accounts & models, Your phone, Your mail, Keys, Memory, Permissions and more.',
    '- Text size in Golaam: Ctrl and + bigger, Ctrl and - smaller, Ctrl and 0 back to normal (Cmd on a Mac).',
    '- When a section does what is asked better, do what you can here and name the section, so the user knows it is there.',
    // The whole guide is a skill (skills/golaam), opened only when asked; a small local model has no skill tool.
    ...(guide ? ["- For anything more about Golaam (what it can do, how, where), load the golaam skill first: it is Golaam's own guide."] : []),
    ...(mail ? [] : ['- Mail is not set up: Golaam can read, draft and send the user\'s email once they add their mailbox in Settings › Your mail. Offer that when they want to send or read email, before steps for another program.']),
  ].join('\n');
}

/**
 * A Studio project's chat (its folder is <home>/studio/work/<id>, web-ui/studio-projects.mjs) is told so:
 * which project, that the person's photos take Studio's road, where to save, and that Ready to post
 * ends it. Film R (2026-11-27): "make my jewellery photos look beautiful" in the project "Ballery" got a
 * homemade crop, because nothing said the chat was a Studio project. Decided by the folder, never by
 * the words or their language. Empty anywhere else. Claude on the plan gets the same (providers/claude-plan).
 */
export function studioProjectNote(folder, home) {
  if (!folder || !home) return '';
  const work = path.resolve(home, 'studio', 'work');
  const rel = path.relative(work, path.resolve(folder));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(path.sep)) return '';
  let name = rel;
  try {
    const project = JSON.parse(fs.readFileSync(path.join(folder, 'project.json'), 'utf8'));
    if (typeof project?.name === 'string' && project.name.trim()) name = project.name.trim();
  } catch { /* an older folder: named after itself */ }
  return [
    `This chat is Studio's project "${name}"; its folder: ${path.resolve(folder)}. What the person brings here is for posting.`,
    "- The person's own photos (made beautiful, cleaned, put in a scene, sized, captioned, made ready to post): take Studio's road, the studio skill (with its steps studio-clean, studio-compose, studio-inspect, studio-size, studio-caption), not a picture tool alone or a script of your own.",
    '- Save what you make into this folder (a finished picture that passed the check in a final folder), then save it with ReadyToPost, so the person sees it in the project\'s Kit tab and can send it to their phone.',
    `- Write the words (captions, hashtags, alt text) as the shop profile says: ${path.join(path.resolve(home), 'studio', 'brand', '01-shop-profile.md')}.`,
    '- Recordings here: Listen, EditRecording, then ReadyToPost the same way.',
  ].join('\n');
}

/** The note once, at the end of a chat's instructions. */
export function withStudioNote(system, note) {
  if (!note || system.some(s => s.includes(note.split('\n')[0]))) return system;
  return [...system, note];
}

/** Whether the model answering is a small local one (Ollama's), not lifted by GOLAAM_LOCAL_ALL_TOOLS=1. */
export const isSmallLocal = (model, env = process.env) => (model?.providerID ?? model?.provider?.id) === 'ollama' && env.GOLAAM_LOCAL_ALL_TOOLS !== '1';

/**
 * The most a model's chat may hold for it to count as small (tokens). ChatGPT Web's Luna holds 28,000 and
 * its Plus "low" 32,000; the next size up there is 80,000.
 */
export const SMALL_BUDGET = 40_000;

/** Whether a model's whole chat is small (its `limit.context`, as Golaam's config told OpenCode). */
export const isSmallBudget = model => {
  const holds = Number(model?.limit?.context);
  return holds > 0 && holds <= SMALL_BUDGET;
};

/**
 * Whether a model reads Golaam's short guide in place of OpenCode's coding manual and skill list
 * (~15,000 characters): a small local model (M16), and any model whose chat is small. The user,
 * 2026-11-10, ChatGPT Web's Luna: the bar said 92% after two short messages and the second was answered
 * with the engine's tidy-up summary. Measured: Luna's chat holds 28,000 tokens, 21,000 before a tidy-up;
 * ChatGPT's own hidden instructions are counted as 8,192 and Golaam's instructions came to ~10,000 by the
 * provider's count, three quarters of them that manual. An Ollama model follows its own switch
 * (isSmallLocal): GOLAAM_LOCAL_ALL_TOOLS=1 is the user saying this computer runs a big one.
 */
export const readsShortGuide = (model, env = process.env) =>
  (model?.providerID ?? model?.provider?.id) === 'ollama' ? isSmallLocal(model, env) : isSmallBudget(model);

/** The map once, right after Golaam's identity, in a chat only (an agent's profile needs no map). */
export function withMap(system, map) {
  if (system.some(s => s.startsWith("Golaam's own screen"))) return system;
  const at = system.findIndex(s => s.startsWith(IDENTITY));
  return at < 0 ? [map, ...system] : [...system.slice(0, at + 1), map, ...system.slice(at + 1)];
}

export default {
  id: 'golaam-identity',
  async server(input, options = {}) {
    const home = typeof options.home === 'string' && options.home ? options.home : '';
    // This engine's folder: a Studio project's chat is told so (film R).
    const folder = typeof input?.directory === 'string' ? input.directory : '';
    return {
      'experimental.chat.system.transform': async (input, output) => {
        let next = withIdentity(output.system);
        const short = readsShortGuide(input?.model);
        if (short) next = withLocalGuide(next);
        if (input?.sessionID) {
          const { mailReady } = await import('./mail.mjs');
          next = withMap(next, golaamMap({ mail: home ? await mailReady(home).catch(() => true) : true, guide: !short }));
        }
        // A chat only: OpenCode also runs this hook to write a new agent's profile (agent.ts), with no session.
        if (input?.sessionID) next = withWriting(next);
        if (input?.sessionID) next = withStudioNote(next, studioProjectNote(folder, home));
        output.system.splice(0, output.system.length, ...next);
      },
    };
  },
};
