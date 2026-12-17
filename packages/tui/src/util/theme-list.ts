// golaam: an app's own themes in the theme list. OPENCODE_THEME_LIST="id=Title,id=Title,…":
// these first, in this order, with these names, under the app's name (OPENCODE_APP_NAME);
// every other theme after them, A-Z, under "More themes". OPENCODE_THEME_HIDE="a,b": left
// out. OPENCODE_DEFAULT_THEME: the theme before the user picks one (else "opencode").
// Unset: the list as before (all themes, A-Z, by name).

type Env = Record<string, string | undefined>

export function defaultTheme(env: Env = process.env) {
  return env.OPENCODE_DEFAULT_THEME || "opencode"
}

function listed(env: Env) {
  return (env.OPENCODE_THEME_LIST ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const at = item.indexOf("=")
      return at > 0 ? { value: item.slice(0, at).trim(), title: item.slice(at + 1).trim() } : { value: item, title: item }
    })
}

export function themeOptions(
  names: readonly string[],
  env: Env = process.env,
): { title: string; value: string; category?: string }[] {
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" })
  const first = listed(env)
  const hidden = new Set((env.OPENCODE_THEME_HIDE ?? "").split(",").map((n) => n.trim()).filter(Boolean))
  if (!first.length && !hidden.size) return [...names].sort(byName).map((value) => ({ title: value, value }))
  const app = env.OPENCODE_APP_NAME || "Yours"
  const have = new Set(names)
  const top = first.filter((item) => have.has(item.value) && !hidden.has(item.value))
  const taken = new Set(top.map((item) => item.value))
  const rest = names.filter((name) => !taken.has(name) && !hidden.has(name)).sort(byName)
  return [
    ...top.map((item) => ({ title: item.title, value: item.value, category: app })),
    ...rest.map((value) => ({ title: value, value, category: top.length ? "More themes" : undefined })),
  ]
}
