// ─────────────────────────────────────────────────────────────────────────────
// The Next terminal's line to Golaam's manager (the Next page's server): its
// routes, with the page's token, and opening the page at one place. Every door
// (board 6) goes through here, so the terminal and the page always read and
// change the same memory, Activity, accounts and reports (one road).
// The launcher (open-terminal.ps1) gives GOLAAM_WEB_URL and GOLAAM_PAGE_TOKEN.
// ─────────────────────────────────────────────────────────────────────────────
import { spawn } from "node:child_process"
import path from "node:path"

export const pageUrl = process.env.GOLAAM_WEB_URL || ""
const pageToken = process.env.GOLAAM_PAGE_TOKEN || ""

/** A request to Golaam's manager; its JSON, or an Error in plain words. */
export async function pageApi<T = any>(method: "GET" | "POST" | "PUT" | "DELETE", route: string, body?: unknown): Promise<T> {
  if (!pageUrl || !pageToken) throw new Error("Golaam's page is not known to this terminal: open it with golaam.")
  const res = await fetch(pageUrl.replace(/\/$/, "") + route, {
    method,
    headers: { "x-golaam-token": pageToken, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => undefined)
  if (!res) throw new Error("Golaam's page is not answering. Is Golaam running?")
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string }
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `Golaam's page said no (${res.status}).`)
  return data
}

/**
 * Files from this computer to the manager, as the page uploads them (its
 * /api/upload, into Golaam-Next's attachments): where each was saved.
 * (Board "Research with your own sources": a research's own files.)
 */
export async function pageUpload(files: { name: string; bytes: Uint8Array<ArrayBuffer> }[]): Promise<{ name: string; path: string }[]> {
  if (!pageUrl || !pageToken) throw new Error("Golaam's page is not known to this terminal: open it with golaam.")
  const form = new FormData()
  for (const f of files) form.append("file", new Blob([f.bytes]), f.name)
  const res = await fetch(pageUrl.replace(/\/$/, "") + "/api/upload", { method: "POST", headers: { "x-golaam-token": pageToken }, body: form }).catch(() => undefined)
  if (!res) throw new Error("Golaam's page is not answering. Is Golaam running?")
  if (!res.ok) throw new Error(`Golaam's page did not take the files (${res.status}).`)
  const data = (await res.json().catch(() => ({}))) as { files?: { name: string; path: string }[] }
  return data.files ?? []
}

/**
 * While this terminal is open it holds one connection to Golaam's manager, so
 * "While Golaam is open" (Settings › Background) counts it, and a Golaam started
 * hidden stops a moment after its last window closes (web-ui/routes/presence.mjs).
 * When the terminal exits, the connection goes with it. Lost (Golaam restarted):
 * tried again every few seconds. `window` names this window (off-record-door.ts
 * newWindowId): when it closes, the chat it started off the record is erased.
 */
export function holdPresence(window?: string) {
  if (!pageUrl || !pageToken) return
  const hold = async () => {
    for (;;) {
      try {
        const res = await fetch(pageUrl.replace(/\/$/, "") + "/api/presence?screen=terminal" + (window ? `&window=${encodeURIComponent(window)}` : ""), { headers: { "x-golaam-token": pageToken } })
        const reader = res.body?.getReader()
        while (reader && !(await reader.read()).done) {}
      } catch {
        /* not answering: try again */
      }
      await new Promise((r) => setTimeout(r, 3000))
    }
  }
  void hold()
}

/** A route that answers plain text (a research report), or an Error in plain words. */
export async function pageText(route: string): Promise<string> {
  if (!pageUrl || !pageToken) throw new Error("Golaam's page is not known to this terminal: open it with golaam.")
  const res = await fetch(pageUrl.replace(/\/$/, "") + route, { headers: { "x-golaam-token": pageToken } }).catch(() => undefined)
  if (!res) throw new Error("Golaam's page is not answering. Is Golaam running?")
  if (!res.ok) throw new Error(`Golaam's page said no (${res.status}).`)
  return res.text()
}

export type Workspace = { id: string; name: string; path: string; isDefault?: boolean }

const same = (a: string, b: string, platform: string) => {
  const norm = (p: string) => path.resolve(p).replace(/[\\/]+$/, "")
  return platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}

/** The workspace that is this folder, if Golaam knows it as one. */
export function workspaceFor(dir: string, workspaces: readonly Workspace[], platform = process.platform): Workspace | undefined {
  return workspaces.find((w) => w.path && same(w.path, dir, platform))
}

/**
 * Starts an opener and lets it go. A start that fails (no xdg-open on this Linux, no powershell.exe off
 * Windows) is an 'error' event: unheard, it was thrown and took the whole terminal down (break-it H6).
 */
function launch([cmd, args]: [string, string[]]) {
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true })
  child.on("error", () => {})
  child.unref()
}

/** A sign-in page in the user's own browser (a code to enter there); only https. */
export function openInBrowser(url: string) {
  if (!/^https:\/\/[^\s"'<>]+$/.test(url)) return
  // Windows: the link handler itself, no shell (cmd would read an & in the address as a command).
  launch(
    process.platform === "win32"
      ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]],
  )
}

/**
 * What opens Golaam's page at one place (a section, or settings:<tab>). Windows: Golaam as an app
 * (open-golaam.ps1 -Open, which asks for its own code). Mac and Linux have no open-golaam.ps1: the
 * page's own address with ?open=<where> in the browser, as Windows does when it has no Edge or Chrome,
 * with a one-time code, never the key (security L2: an opener's address sits on the browser's command
 * line, which other accounts can read on Mac and Linux). The key only if Golaam gave no code (a Golaam
 * started before this one knew codes).
 */
export function pageOpener(
  where: string,
  platform: string = process.platform,
  page: { url: string; token: string } = { url: pageUrl, token: pageToken },
  code?: string,
): [string, string[]] | undefined {
  if (!/^[a-z]+(:[a-z-]+)?$/.test(where)) return undefined
  if (platform === "win32") {
    const script = path.join(import.meta.dirname, "..", "open-golaam.ps1")
    return ["powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Open", where]]
  }
  if (!page.url || !page.token) return undefined
  const key = code ? `code=${encodeURIComponent(code)}` : `token=${encodeURIComponent(page.token)}`
  const url = `${page.url.replace(/\/$/, "")}/?${key}&open=${where}`
  return [platform === "darwin" ? "open" : "xdg-open", [url]]
}

/** Opens Golaam's page at one place (pageOpener), with a one-time code off Windows. */
export async function openOnPage(where: string) {
  const code = process.platform === "win32" ? undefined : await pageApi<{ code?: string }>("POST", "/api/open-code", {}).then((r) => r.code, () => undefined)
  const opener = pageOpener(where, process.platform, undefined, code)
  if (opener) launch(opener)
}
