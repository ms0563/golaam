// Break-it H6 (2026-10-30): the Next terminal's "open on the page" doors spawned powershell.exe on every
// system, and neither opener listened for a failed start: on Mac and Linux (no powershell.exe; a Linux
// without xdg-open) the spawn's error went uncaught and took the whole terminal down. Here PATH is empty,
// so no opener can start (and nothing real opens): the terminal must stay up.
import { afterEach, describe, expect, test } from "bun:test"
import * as page from "./page"

const path0 = process.env.PATH
afterEach(() => {
  process.env.PATH = path0
})
const uncaught = async (run: () => void) => {
  const seen: unknown[] = []
  const keep = (e: unknown) => seen.push(e)
  process.on("uncaughtException", keep)
  try {
    process.env.PATH = ""
    run()
    await new Promise((r) => setTimeout(r, 300))
  } finally {
    process.off("uncaughtException", keep)
  }
  return seen
}

describe("an opener that cannot start never takes the terminal down", () => {
  test("a sign-in page in the browser", async () => {
    expect(await uncaught(() => page.openInBrowser("https://example.com/device"))).toEqual([])
  })

  test("Golaam's window at one place", async () => {
    expect(await uncaught(() => page.openOnPage("activity"))).toEqual([])
  })
})

describe("what opens Golaam's page at one place, on each system", () => {
  const known = { url: "http://127.0.0.1:3747/", token: "t k" }

  test("Windows: Golaam as an app (open-golaam.ps1 -Open)", () => {
    const [cmd, args] = page.pageOpener!("settings:memory", "win32", known)!
    expect(cmd).toBe("powershell.exe")
    expect(args.slice(-2)).toEqual(["-Open", "settings:memory"])
  })

  test("Mac and Linux: the page's own address, at that place, in the browser, with a one-time code, never the key (security L2)", () => {
    expect(page.pageOpener!("activity", "darwin", known, "c0de")).toEqual(["open", ["http://127.0.0.1:3747/?code=c0de&open=activity"]])
    expect(page.pageOpener!("settings:memory", "linux", known, "c/de")).toEqual(["xdg-open", ["http://127.0.0.1:3747/?code=c%2Fde&open=settings:memory"]])
    // No code given (a Golaam started before codes): the key, as before.
    expect(page.pageOpener!("activity", "linux", known)).toEqual(["xdg-open", ["http://127.0.0.1:3747/?token=t%20k&open=activity"]])
  })

  test("nothing when the page is not known, or the place is not a known shape", () => {
    expect(page.pageOpener!("activity", "linux", { url: "", token: "" })).toBeUndefined()
    expect(page.pageOpener!("x&token=evil", "linux", known)).toBeUndefined()
    expect(page.pageOpener!("x&y", "win32", known)).toBeUndefined()
  })
})
