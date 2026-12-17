// golaam: the words of one step in the "dots" chat (OPENCODE_TRANSCRIPT_STYLE=dots):
// "● <name> <detail>" and, under it, "└ <result>" lines, as the old Golaam showed a step
// and what came back. Only words here; routes/session/dots.tsx draws them.
import stripAnsi from "strip-ansi"

export type ToolStatus = "pending" | "running" | "completed" | "error"

export type ToolLineInput = {
  tool: string
  status: ToolStatus
  input: Record<string, unknown>
  metadata: Record<string, unknown>
  output?: string
  error?: string
  /** How a path is shown (relative to the chat's folder, ~ for home). */
  path?: (value: string | undefined) => string
}

export type ToolLine = {
  name: string
  detail: string
  /** What came back, one entry per line under "└". */
  result: string[]
  /** The result is a failure or a refusal (drawn in the error colour). */
  failed: boolean
}

/** How many lines of a command's output are shown before "… +N lines". */
export const OUTPUT_LINES = 4

const str = (value: unknown) => (typeof value === "string" ? value : undefined)
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
const rec = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`
const firstLine = (text: string) => text.trim().split("\n")[0] ?? ""

/** A refusal (the user or a rule said no), not a failure. */
export function isRefusal(error: string | undefined) {
  return Boolean(
    error &&
      (error.includes("QuestionRejectedError") ||
        error.includes("rejected permission") ||
        error.includes("specified a rule") ||
        error.includes("user dismissed")),
  )
}

/** The first lines of some output, then "… +N lines". */
export function outputLines(text: string, max = OUTPUT_LINES): string[] {
  const lines = stripAnsi(text).replace(/\s+$/, "").split("\n")
  if (lines.length === 1 && lines[0] === "") return []
  if (lines.length <= max) return lines
  return [...lines.slice(0, max), `… +${lines.length - max} lines`]
}

function compact(input: Record<string, unknown>, omit: string[] = []) {
  return Object.entries(input)
    .filter(([key, value]) => !omit.includes(key) && value !== undefined && typeof value !== "object")
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" ")
}

export function toolLine(p: ToolLineInput): ToolLine {
  const path = p.path ?? ((value) => value ?? "")
  const done = p.status === "completed"
  const where = (value: unknown) => (str(value) ? ` in ${path(str(value))}` : "")
  let name = p.tool
  let detail = compact(p.input)
  let result: string[] = []

  switch (p.tool) {
    case "bash":
    case "shell": {
      name = "Run"
      detail = firstLine(str(p.input.command) ?? "")
      const out = str(p.metadata.output) ?? ""
      result = outputLines(out)
      const exit = num(p.metadata.exit)
      if (done && !result.length) result = [exit ? `exit ${exit}` : "(no output)"]
      else if (done && exit) result.push(`exit ${exit}`)
      break
    }
    case "read": {
      name = "Read"
      detail = path(str(p.input.filePath))
      const display = rec(p.metadata.display)
      // golaam: a document a plugin gave as text starts "[name: what it was]" (golaam/plugins/documents.mjs).
      const document = /^\[[^\]\n]+?: ([^\]\n]+)\]$/.exec((str(display?.text) ?? "").split("\n")[0] ?? "")?.[1]
      if (done && display?.type === "file" && document && (num(display.lineStart) ?? 1) === 1) result = [document]
      else if (done && display?.type === "file") {
        const start = num(display.lineStart) ?? 1
        const end = num(display.lineEnd) ?? start
        result = [`Read ${plural(Math.max(0, end - start + 1), "line")}`]
      } else if (done && display?.type === "directory") result = ["Listed the folder"]
      else if (done) result = ["Read"]
      break
    }
    case "write": {
      name = "Write"
      detail = path(str(p.input.filePath))
      const content = str(p.input.content) ?? ""
      if (done) result = [`Wrote ${plural(content ? content.replace(/\n$/, "").split("\n").length : 0, "line")}`]
      break
    }
    case "edit": {
      name = "Edit"
      detail = path(str(p.input.filePath))
      const diff = rec(p.metadata.filediff)
      const added = num(diff?.additions)
      const removed = num(diff?.deletions)
      if (done && added !== undefined && removed !== undefined) result = [`+${added} −${removed}`]
      else if (done) result = ["Edited"]
      break
    }
    case "apply_patch": {
      name = "Patch"
      const files = Array.isArray(p.metadata.files) ? p.metadata.files.map(rec).filter(Boolean) : []
      detail = files.map((file) => str(file!.relativePath) ?? "").filter(Boolean).join(", ")
      if (done) result = files.length ? [plural(files.length, "file") + " changed"] : ["Patched"]
      break
    }
    case "glob": {
      name = "Find"
      detail = `"${str(p.input.pattern) ?? ""}"${where(p.input.path)}`
      const count = num(p.metadata.count)
      if (done && count !== undefined) result = [plural(count, "file")]
      break
    }
    case "grep": {
      name = "Search"
      detail = `"${str(p.input.pattern) ?? ""}"${where(p.input.path)}`
      const matches = num(p.metadata.matches)
      if (done && matches !== undefined) result = [plural(matches, "match", "matches")]
      break
    }
    case "webfetch": {
      name = "Fetch"
      detail = str(p.input.url) ?? ""
      break
    }
    case "websearch": {
      name = "Web search"
      detail = `"${str(p.input.query) ?? ""}"`
      const results = num(p.metadata.numResults)
      if (done && results !== undefined) result = [plural(results, "result")]
      break
    }
    case "skill": {
      name = "Skill"
      detail = str(p.input.name) ?? ""
      break
    }
    default: {
      // golaam: a tool that says its step in words (metadata.detail; metadata.result, the line under it;
      // metadata.name, its kind of step: "Documents" for FillPdfForm).
      const own = str(p.metadata.detail)
      if (own) {
        name = str(p.metadata.name) ?? name
        detail = own
        result = Array.isArray(p.metadata.result) ? p.metadata.result.filter((r): r is string => typeof r === "string" && r !== "") : []
        break
      }
      if (done && p.output?.trim()) result = outputLines(p.output, 3)
    }
  }

  if (p.status === "error") {
    const refused = isRefusal(p.error)
    return { name, detail, result: [refused ? "Refused" : firstLine(p.error ?? "Failed")], failed: true }
  }
  return { name, detail, result, failed: false }
}
