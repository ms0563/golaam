import { describe, expect, test } from "bun:test"
import { chatOptions, tagBody, tagOptions } from "./tag-door"

// Board "Batch 2, drawn", A (A1a): /tag in the Next terminal.
describe("/tag in the terminal", () => {
  test("asks for this chat, in its folder", () => {
    expect(tagBody("study", "ses_abc123", "C:/desk")).toEqual({ tag: "study", session: "ses_abc123", directory: "C:/desk" })
  })

  test("your tags: how many chats each, and whether this chat has it", () => {
    expect(tagOptions([{ tag: "study", count: 3 }, { tag: "work", count: 1 }], ["study"])).toEqual([
      { title: "study", value: "study", description: "3 chats · on this chat" },
      { title: "work", value: "work", description: "1 chat" },
    ])
  })

  test("a tag's chats: the title, when, the folder", () => {
    const now = Date.parse("2026-10-14T12:00:00Z")
    expect(chatOptions([{ id: "ses_1", title: "How computers work", updated: now - 2 * 3_600_000, directory: "C:/Users/me/Desktop" }], now)).toEqual([
      { title: "How computers work", value: "ses_1", description: "2h ago · Desktop" },
    ])
  })
})
