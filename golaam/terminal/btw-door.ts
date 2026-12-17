// ─────────────────────────────────────────────────────────────────────────────
// /btw in the Next terminal: a side question that does not derail the chat
// (board "Batch 1, drawn", C)
// ─────────────────────────────────────────────────────────────────────────────
// "/btw what does RAM stand for?" is caught on the typing line (setupTypedCommands),
// asked by the page's server in a copy of the chat with no tools (routes/btw.mjs),
// and answered in a box just above the typing line until Esc. Never added to the
// chat; works while it is answering. Only the words live here, with no UI, so they
// can be tested; golaam-terminal.tsx draws them.
// ─────────────────────────────────────────────────────────────────────────────

export const BTW_FOOT = "not added to the chat · esc closes"
export type BtwState = { question: string; state: "asking" | "answer" | "error"; text: string }

/** What the server needs: the question, this chat and its folder, the model picked here. */
export function btwBody(question: string, sessionID?: string, directory?: string, model?: { providerID: string; modelID: string }) {
  return {
    question,
    ...(sessionID ? { session: sessionID } : {}),
    ...(sessionID && directory ? { directory } : {}),
    ...(model ? { provider: model.providerID, model: model.modelID } : {}),
  }
}

/** The answer as lines to draw, a run of blank lines kept to one. */
export function btwLines(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().split("\n")
}
