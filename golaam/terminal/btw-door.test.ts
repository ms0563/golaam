import { describe, expect, test } from "bun:test"
import { BTW_FOOT, btwBody, btwLines } from "./btw-door"

// Board "Batch 1, drawn", C: /btw in the Next terminal.
describe("/btw in the terminal", () => {
  test("asks for this chat, in its folder, with the model picked here", () => {
    expect(btwBody("what does RAM stand for?", "ses_abc123", "C:/desk", { providerID: "nvidia", modelID: "nemotron" })).toEqual({
      question: "what does RAM stand for?",
      session: "ses_abc123",
      directory: "C:/desk",
      provider: "nvidia",
      model: "nemotron",
    })
    // On the home screen there is no chat yet: just the question and the model.
    expect(btwBody("hi?", undefined, undefined, undefined)).toEqual({ question: "hi?" })
  })

  test("the answer as lines, blank runs kept to one; the foot says it is not in the chat", () => {
    expect(btwLines("Random Access Memory.\n\n\n\nShort-term memory.")).toEqual(["Random Access Memory.", "", "Short-term memory."])
    expect(BTW_FOOT).toBe("not added to the chat · esc closes")
  })
})
