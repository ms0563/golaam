// golaam (UPSTREAM-EDITS.md): a chat's generated title as plain words. Small models answer the title
// request in markdown and quotes ('**"Getting Started with Golaam"**'), and the title shows as-is in the
// terminal's window and chat list and on the page.

/** The title line without markdown emphasis, a heading mark, or the quotes around it. */
export function tidyTitle(line: string): string {
  let t = line.trim().replace(/^#{1,6}\s+/, "").replace(/^(title|chat title)\s*:\s*/i, "")
  t = t.replace(/(\*\*|__|\*|_|`)(.+?)\1/g, "$2").replace(/^[*_`]+|[*_`]+$/g, "")
  t = t.trim().replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, "").trim()
  return t
}
