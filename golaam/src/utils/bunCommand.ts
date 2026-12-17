// One way to start a Golaam worker of its own under Bun: the background runner, a task's worker, a
// research job. Found by the break-it pass (H6, 2026-10-30): at sign-in on a Mac launchd gives the runner
// no PATH, so a worker started as bare `bun` was not found; and an unheard failed start is thrown, which
// took the runner itself down and left its task saying "running".
import { spawn, type ChildProcess } from 'child_process'

/** This bun, by its own path, when running under one (no PATH needed); otherwise bun by name. */
export function bunCommand(): string {
  if (process.versions.bun && /bun(\.exe)?$/i.test(process.execPath)) return process.execPath
  return process.platform === 'win32' ? 'bun.exe' : 'bun'
}

/**
 * A detached worker under bun that outlives its parent (Windows: its own process group; POSIX:
 * `detached` = setsid). Never `shell: true`: on Windows the shell joins argv without quoting. A start
 * that fails is heard (onError), never thrown; its pid is then undefined.
 */
export function startDetached(
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
  onError: (err: Error) => void = () => {},
  bun: string = bunCommand(),
): ChildProcess {
  const DETACHED_PROCESS = 0x00000008
  const CREATE_NEW_PROCESS_GROUP = 0x00000200
  const child = spawn(bun, args, {
    ...options,
    stdio: 'ignore',
    detached: true,
    windowsHide: true,
    ...(process.platform === 'win32' ? { creationflags: DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP } : {}),
  })
  child.on('error', onError)
  child.unref()
  return child
}
