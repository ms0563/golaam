// ─────────────────────────────────────────────────────────────────────────────
// Golaam's skills, made ready when they run (OpenCode plugin)
// ─────────────────────────────────────────────────────────────────────────────
// The sectors are OpenCode skills (golaam/skills, added by golaamPlugins in
// web-ui/routes/opencode.mjs). Some need more than their text: Studio and
// Job search work in a workspace in golaam-next's home, seeded with their
// helpers and templates, and their text names that workspace by placeholder
// ({{STUDIO_DIR}}, {{JOBSEARCH_DIR}}, {{STUDIES_DIR}}, …). This fills them in, in both ways a skill is used:
//   "/studio-clean …"      OpenCode's command.execute.before, on the text
//                          the command sends
//   the model opens one    tool.execute.after for OpenCode's `skill` tool,
//                          on the text the tool returns
// One table, PREPARERS: a family of skills and what makes its text ready.
// ─────────────────────────────────────────────────────────────────────────────
import { isJobSearchCommand, jobSearchPrompt } from '../src/skills/bundled/jobSearch.ts';
import { isStudioCommand, studioPrompt } from '../src/skills/bundled/studio.ts';
import { isStudiesCommand, studiesPrompt } from '../src/skills/bundled/studies.ts';

/** [is this skill one of the family, make its text ready]. */
export const PREPARERS = [
  [isStudioCommand, text => studioPrompt(text)],
  [isJobSearchCommand, text => jobSearchPrompt(text)],
  [isStudiesCommand, text => studiesPrompt(text)],
];

/** The preparer for a skill, or null when it needs none. */
export function preparerFor(name, preparers = PREPARERS) {
  const found = preparers.find(([matches]) => typeof name === 'string' && matches(name));
  return found ? found[1] : null;
}

export function skillsPlugin({ preparers = PREPARERS } = {}) {
  return {
    id: 'golaam-skills',
    async server() {
      return {
        // A command's text arrives in its first text part (OpenCode's template,
        // then what was typed after it).
        'command.execute.before': async (input, output) => {
          const prepare = preparerFor(input?.command, preparers);
          const part = prepare ? output?.parts?.find(p => p?.type === 'text' && typeof p.text === 'string') : null;
          if (part) part.text = await prepare(part.text);
        },
        'tool.execute.after': async (input, output) => {
          if (input?.tool !== 'skill' || typeof output?.output !== 'string') return;
          const prepare = preparerFor(input.args?.name, preparers);
          if (prepare) output.output = await prepare(output.output);
        },
      };
    },
  };
}

export default skillsPlugin();
