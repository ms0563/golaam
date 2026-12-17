import { describe, expect, test } from "bun:test"
import { OFF_RECORD_MARK as ENGINE_MARK } from "../web-ui/routes/opencode.mjs"
import { OFF_RECORD_WORDS as PAGE } from "../web-ui/public/sections/off-record.mjs"
import { OFF_RECORD_MARK, OFF_WORDS, isOffRecord, lastToCarryOn, newWindowId } from "./off-record-door"

// Board "Off the record" v3 (https://claude.ai/artifact/AuzRSkDArBhf9crE9m7ikB): /offrecord in the Next terminal.
describe("/offrecord in the terminal", () => {
  test("the words as drawn; the line is the page's, and says what it makes stays (T7a)", () => {
    expect(OFF_WORDS.command).toBe("Start a chat Golaam keeps nothing of")
    expect(OFF_WORDS.title).toBe("Off the record")
    expect(OFF_WORDS.line).toBe(`${PAGE.line} Files it makes for you stay.`)
    expect(OFF_WORDS.placeholder).toBe("Ask Golaam anything… (off the record)")
    expect(OFF_WORDS.status).toBe("off the record")
  })

  test("a chat is off the record by the engine's mark on it", () => {
    expect(OFF_RECORD_MARK).toBe(ENGINE_MARK)
    expect(isOffRecord({ golaamOffRecord: true, golaamColor: "blue" })).toBe(true)
    expect(isOffRecord({ golaamColor: "blue" })).toBe(false)
    expect(isOffRecord(undefined)).toBe(false)
  })

  test("the opening screen's chat to carry on is never one off the record", () => {
    const off = { title: "Off the record", metadata: { golaamOffRecord: true } }
    const plain = { title: "Trip to Sylhet", metadata: undefined }
    expect(lastToCarryOn([off, plain])).toBe(plain)
    expect(lastToCarryOn([off])).toBeUndefined()
    expect(lastToCarryOn(undefined)).toBeUndefined()
  })

  test("each window names itself in plain letters the page's server takes", () => {
    const a = newWindowId()
    expect(a).toMatch(/^w_[A-Za-z0-9]{12,}$/)
    expect(newWindowId()).not.toBe(a)
  })
})
