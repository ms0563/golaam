// ─────────────────────────────────────────────────────────────────────────────
// A background task's turn, as its folder records it (web-ui/task-run.mjs)
// ─────────────────────────────────────────────────────────────────────────────
// Pure pieces of the worker, so they are tested without starting OpenCode:
//   reviewAnswer  what a review decided, as the engine's answer to OpenCode
//   taskRecorder  the engine's page events, as the folder's files
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A review's decision (tasks.ts askReview), as the engine's answer. A refusal
 * keeps its reason (OpenCode gives it to the model as feedback). A command the
 * user changed before approving cannot replace the one OpenCode asked about,
 * so it goes back as feedback: run this instead.
 */
export function reviewAnswer(decision, card) {
  if (decision?.behavior !== 'allow') return { behavior: 'deny', message: decision?.message ?? 'Declined.' };
  const command = decision.updatedInput?.command;
  if (typeof command === 'string' && command.trim() && command !== card?.input?.command) {
    return { behavior: 'deny', message: `The user changed this command before approving it. Run this instead: ${command}` };
  }
  return { behavior: 'allow' };
}

/**
 * The engine's events for one turn, written as the old worker wrote them:
 * the last thing it said (at most once a second), what it is doing in words,
 * and its to-do list counted (TodoWrite). `files` is tasks.ts's taskFiles for
 * the task's folder; `describeTool` is tasks.ts's.
 */
export function taskRecorder({ files, describeTool, now = () => Date.now(), onFirstReply = () => {} }) {
  const texts = new Map();
  let lastSaved = 0;
  return (name, data) => {
    if (name === 'assistant_delta') {
      onFirstReply();
      texts.set(data.index, (texts.get(data.index) ?? '') + data.text);
      if (now() - lastSaved > 1000) {
        lastSaved = now();
        const text = [...texts.values()].pop()?.trim();
        if (text) files.lastText(text);
      }
    } else if (name === 'tool_call') {
      onFirstReply();
      if (data.name === 'TodoWrite' && Array.isArray(data.input?.todos)) {
        const todos = data.input.todos;
        const doing = todos.find(t => t.status === 'in_progress');
        files.progress({
          done: todos.filter(t => t.status === 'completed').length,
          total: todos.length,
          current: doing ? String(doing.activeForm || doing.content || '') : '',
          steps: todos.map(t => ({
            title: String((t.status === 'in_progress' ? t.activeForm : '') || t.content || ''),
            status: t.status === 'completed' || t.status === 'in_progress' ? t.status : 'pending',
          })),
        });
      } else {
        files.doing(describeTool(data.name, data.input ?? {}));
      }
    }
  };
}
