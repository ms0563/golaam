// Hermetic: the script runner is faked, and the Python helpers run only on
// inputs that fail before any request (no network), in a throwaway home.
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPython, REACH_DIR, REACH_FETCH_SCRIPT, reachFetch, reachRead } from './reach.ts'

const said = (out: object, code = 0) => async () => ({ out: JSON.stringify(out), err: '', code })

describe('ReachFetch', () => {
  test("its helpers are the reach skill's own, next to its SKILL.md", () => {
    expect(existsSync(join(REACH_DIR, 'SKILL.md'))).toBe(true)
    expect(existsSync(REACH_FETCH_SCRIPT)).toBe(true)
    expect(REACH_FETCH_SCRIPT.replace(/\\/g, '/').endsWith('golaam/skills/reach/helpers/fetch.py')).toBe(true)
  })

  test('fetch.py is run with the address, and a backend only when one is forced', async () => {
    const calls: string[][] = []
    const run = async (python: string, args: string[]) => {
      calls.push([python, ...args])
      return { out: JSON.stringify({ ok: true, backend: 'jina', content: 'the page' }), err: '', code: 0 }
    }
    expect(await reachFetch({ url: 'https://example.com/a' }, { python: 'py', run })).toBe('Read via jina:\n\nthe page')
    await reachFetch({ url: 'https://example.com/a', backend: 'auto' }, { python: 'py', run })
    await reachFetch({ url: 'https://example.com/a', backend: 'jina' }, { python: 'py', run })
    expect(calls).toEqual([
      ['py', REACH_FETCH_SCRIPT, '--url', 'https://example.com/a'],
      ['py', REACH_FETCH_SCRIPT, '--url', 'https://example.com/a'],
      ['py', REACH_FETCH_SCRIPT, '--url', 'https://example.com/a', '--backend', 'jina'],
    ])
  })

  test("an API backend's answer is read too, not only the page reader's", async () => {
    // The old tool wanted `content`, which only jina gives: Hacker News, RSS,
    // V2EX, yt-dlp and Reddit's JSON all came back "could not read that page".
    const result = await reachRead('https://news.ycombinator.com/item?id=1', {
      python: 'py',
      run: said({ ok: true, backend: 'hnapi', item: { title: 'Show HN: a thing', score: 12 } }),
    })
    expect(result).toEqual({ ok: true, backend: 'hnapi', content: JSON.stringify({ item: { title: 'Show HN: a thing', score: 12 } }, null, 2) })
  })

  test('a failure is the sentence fetch.py gave, never a throw', async () => {
    expect(await reachFetch({ url: 'https://x.com/a' }, { python: 'py', run: said({ ok: false, error: 'login-walled' }, 1) })).toBe('login-walled')
    expect(await reachFetch({ url: 'https://x.com/a' }, { python: 'py', run: async () => ({ out: '', err: 'Traceback...\nboom', code: 1 }) })).toBe('Traceback...\nboom')
    expect(await reachFetch({ url: 'https://x.com/a' }, { python: 'py', run: async () => ({ out: 'not json', err: '', code: 0 }) })).toContain('unparseable')
    expect(await reachFetch({ url: 'https://x.com/a' }, { python: 'py', run: async () => { throw new Error('ENOENT') } })).toContain('Reach could not start')
    expect(await reachFetch({ url: 'https://x.com/a' }, { python: null })).toContain('needs Python')
  })
})

describe('the reach helpers (Python)', async () => {
  const python = await findPython()
  const home = mkdtempSync(join(tmpdir(), 'gn-reach-'))
  afterAll(() => rmSync(home, { recursive: true, force: true }))
  // Only what Python needs to start; no key, and a home that is not the user's.
  const env = (extra: Record<string, string> = {}) => {
    const out: Record<string, string> = { GOLAAM_CONFIG_DIR: home, HOME: home, USERPROFILE: home, ...extra }
    for (const k of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP']) if (process.env[k]) out[k] = process.env[k] as string
    return out
  }
  const py = (args: string[], extra?: Record<string, string>) => spawnSync(python as string, args, { env: env(extra), encoding: 'utf8', windowsHide: true })
  const helpers = join(REACH_DIR, 'helpers')

  test.skipIf(!python)("a key saved in Settings > Keys (golaam-next's key file) is found, the environment first", () => {
    const read = ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(helpers)}); from channels import key; print(key("EXA_API_KEY"))`]
    expect(py(read).stdout.trim()).toBe('')
    writeFileSync(join(home, '.env'), '# keys\nSERPER_API_KEY=s-1\nEXA_API_KEY="exa-from-file"\n')
    expect(py(read).stdout.trim()).toBe('exa-from-file')
    expect(py(read, { EXA_API_KEY: 'exa-from-env' }).stdout.trim()).toBe('exa-from-env')
    const doctor = JSON.parse(py([join(helpers, 'doctor.py'), '--json', '--channel', 'exa']).stdout)
    expect(doctor.channels[0].backends.exa.status).toBe('ok')
    rmSync(join(home, '.env'))
    const without = JSON.parse(py([join(helpers, 'doctor.py'), '--json', '--channel', 'exa']).stdout)
    expect(without.channels[0].backends.exa).toEqual({ status: 'missing', hint: 'save EXA_API_KEY in Settings > Keys' })
  })

  test.skipIf(!python)('a GitHub address routes to the GitHub API instead of failing as "not scriptable"', () => {
    // A page inside a repository fails before any request, with where to go instead.
    const inside = py([REACH_FETCH_SCRIPT, '--url', 'https://github.com/owner/name/issues/5'])
    expect(JSON.parse(inside.stdout).error).toBe('this is a page inside a repository; read it with WebFetch, or --backend jina')
    const bare = py([REACH_FETCH_SCRIPT, '--url', 'https://github.com/'])
    expect(JSON.parse(bare.stdout).error).toBe('no owner/repository in this GitHub address')
  })

  test.skipIf(!python)("login-walled sites route to golaam-next's Browser tool, never a Chrome integration it does not have", () => {
    // One channel at a time: the full report also runs yt-dlp, which depends on the machine.
    const channel = (name: string) => JSON.parse(py([join(helpers, 'doctor.py'), '--json', '--channel', name]).stdout).channels[0]
    const instagram = channel('instagram')
    expect(Object.keys(instagram.backends)).toEqual(['browser'])
    expect(instagram.setup_hint).toBe('login-walled; the Browser tool uses your own session')
    for (const name of ['web', 'reddit', 'x', 'xiaohongshu', 'zhihu', 'weibo', 'facebook', 'linkedin']) expect(Object.keys(channel(name).backends)).not.toContain('chrome')
    // Every model reads with WebFetch; only some have a search of their own.
    const search = channel('search')
    expect(Object.keys(search.backends)).toEqual(['serper', 'exa', 'websearch'])
    expect(search.backends.websearch.status).toBe('unknown')
  })


  // Board "Research, renovated", E: the route a page takes is asked here, so channels.py stays the one list.
  test.skipIf(!python)('--route names the channel and its backends without fetching anything', () => {
    const ask = (url: string) => JSON.parse(py([REACH_FETCH_SCRIPT, '--route', url]).stdout)
    expect(ask('https://www.youtube.com/watch?v=abc')).toEqual({ ok: true, channel: 'youtube', backends: ['ytdlp', 'webfetch'] })
    expect(ask('https://example.org/article').backends).toEqual(['webfetch', 'jina', 'browser'])
  })

  // A video read by its words: its own track, in its own language; never a language chosen by name.
  test.skipIf(!python)("a video's own words: its own subtitles, else its original captions; the captions read as running text", () => {
    const run = (code: string) => {
      const out = py(['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(helpers)}); import fetch as f; ${code}`])
      if (out.status !== 0) throw new Error(out.stderr)
      return JSON.parse(out.stdout)
    }
    const track = (fmt: string) => [{ ext: 'srv1', url: 'u-srv1' }, { ext: fmt, url: `u-${fmt}` }]
    // Its own subtitles in its own language first.
    expect(run(`print(json.dumps(f.pick_caption_track({'language': 'bn', 'subtitles': {'en': ${JSON.stringify(track('vtt'))}, 'bn': ${JSON.stringify(track('json3'))}}, 'automatic_captions': {}})))`)).toEqual(['json3', 'u-json3', 'bn'])
    // No subtitles: the original automatic captions (named -orig), not a translation.
    expect(run(`print(json.dumps(f.pick_caption_track({'language': 'hi', 'subtitles': {}, 'automatic_captions': {'en': ${JSON.stringify(track('vtt'))}, 'hi-orig': ${JSON.stringify(track('vtt'))}}})))`)).toEqual(['vtt', 'u-vtt', 'hi-orig'])
    expect(run(`print(json.dumps(f.pick_caption_track({'subtitles': {}, 'automatic_captions': {}})))`)).toBeNull()
    const json3 = JSON.stringify({ events: [{ segs: [{ utf8: 'Hello ' }, { utf8: 'there' }] }, { segs: [{ utf8: '\n' }] }, { segs: [{ utf8: 'Hello there' }] }, { segs: [{ utf8: 'second line' }] }] })
    expect(run(`print(json.dumps(f.transcript_from_json3(${JSON.stringify(json3)})))`)).toBe('Hello there second line')
    const vtt = 'WEBVTT\nKind: captions\nLanguage: en\n\n00:00:00.000 --> 00:00:02.000\n<c>Hello</c> there\n\n00:00:02.000 --> 00:00:04.000\nHello there\nand more'
    expect(run(`print(json.dumps(f.transcript_from_vtt(${JSON.stringify(vtt)})))`)).toBe('Hello there and more')
  })

})
