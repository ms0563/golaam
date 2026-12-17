// golaam: one door for connecting providers. OPENCODE_CONNECT_COMMAND names an
// app's own command for it (Golaam's /accounts, which keeps every key in Golaam's
// one keys file and signs in through the engine's own routes). When set, every
// way into "Connect a provider" (/connect, the model list's action, an empty
// provider list, a prompt with no model) runs that command instead, and /connect
// becomes that command's. Unset: OpenCode's own window, as before.

export function connectCommand(env: Record<string, string | undefined> = process.env) {
  const name = (env.OPENCODE_CONNECT_COMMAND ?? "").trim()
  return name || undefined
}

/** Opens the one door: the app's command when it has one, else OpenCode's window. */
export function openConnect(dispatch: (name: string) => void, show: () => void, env: Record<string, string | undefined> = process.env) {
  const name = connectCommand(env)
  if (name) dispatch(name)
  else show()
}
