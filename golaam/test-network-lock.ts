// ─────────────────────────────────────────────────────────────────────────────
// The network lock for Golaam's tests: loaded first by every Golaam test folder
// (each folder's test-home.ts, through its bunfig.toml), so no test can reach
// past this machine. Tests are hermetic (golaam/DEVELOPING.md): a test that forgets to
// fake a sign-in or an answer must not renew, spend or send anything, whatever
// it catches. The old Golaam's lock went in after one did: a router test faked
// Copilot's answer but not the sign-in read before it, renewed a real Copilot
// key with GitHub and saved it into the developer's real credentials
// (2026-09-29). Pinned by web-ui/network-lock.test.mjs.
//
// Only `fetch` is covered (node:http and child processes are not). This
// machine stays reachable: tests start their own servers on 127.0.0.1.
// ─────────────────────────────────────────────────────────────────────────────

const realFetch = globalThis.fetch
const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "[::1]"])

globalThis.fetch = Object.assign((input: string | URL | Request, init?: RequestInit) => {
  let url: URL | null = null
  try {
    url = new URL(input instanceof Request ? input.url : String(input))
  } catch {
    // Not a whole address: fetch gives its own error.
  }
  if (url && (url.protocol === "http:" || url.protocol === "https:") && !THIS_MACHINE.has(url.hostname))
    return Promise.reject(new Error(`tests must not touch the network: ${url.origin}`))
  return realFetch(input, init)
}, realFetch) as typeof fetch
