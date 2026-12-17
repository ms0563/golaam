#!/usr/bin/env bun
// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser, for Golaam-Web:
//   bun browser-cli.mjs control take|give|state   Take control, Give back
//   bun browser-cli.mjs ask                       what a step that acts wants to do
//   bun browser-cli.mjs allow-site <host>         "Always on this site"
//   bun browser-cli.mjs disallow-site <host>      its undo, "Ask again" in Settings → Browser (board 11A)
//   bun browser-cli.mjs keep                      the strip on every page while the user has it (started by take)
//   bun browser-cli.mjs idle-close                close it after 30 unused minutes (Golaam-Web asks now and then)
//   bun browser-cli.mjs info | sign-out <site> | forget   Settings → Browser (board 19)
//   bun browser-cli.mjs mode inside|window        how it shows (board 22)
//   bun browser-cli.mjs clean on|off              a clean browser, or your browser's own extensions and account (board 19)
//   bun browser-cli.mjs chatgpt open|check|cancel|state   ChatGPT Web's sign-in beside the page (board 23), its row
// ─────────────────────────────────────────────────────────────────────────────
// The chat's browser card (board 16) asks through this, as the Activity page
// asks through activity-cli.mjs: the CLI's own code (services/browser), run
// under Bun, one JSON line out. Take control brings the window on screen and
// Golaam's steps wait; Give back sends it off-screen again (board 17).
// ─────────────────────────────────────────────────────────────────────────────
const { allowSite, disallowSite, askText, browserInfo, carryIntoApp, closeIfIdle, endSignIn, forgetAll, giveBack, inControl, keepControl, noteSignIn, openForSignIn, readAsk, setBrowserClean, setBrowserMode, signOut, takeControl } = await import('../src/services/browser/golaamBrowser.ts')
const out = value => console.log(JSON.stringify(value))

const [op = '', verb = '', site = ''] = process.argv.slice(2)
try {
  if (op === 'control' && verb === 'take') {
    await takeControl()
    out({ ok: true, inControl: true })
  } else if (op === 'control' && verb === 'give') {
    await giveBack()
    out({ ok: true, inControl: false })
  } else if (op === 'control' && verb === 'state') {
    out({ ok: true, inControl: inControl() })
  } else if (op === 'ask') {
    // What a step that acts wants to do, for the question under the card (board 16).
    const ask = readAsk()
    out({ ok: true, ask: ask ? { ...ask, question: askText(ask) } : null })
  } else if (op === 'keep') {
    await keepControl()
    out({ ok: true })
  } else if (op === 'info') {
    const info = await browserInfo()
    const home = (await import('node:os')).homedir()
    const downloadsShort = info.downloads.toLowerCase().startsWith(home.toLowerCase()) ? `~${info.downloads.slice(home.length).replace(/\\/g, '/')}` : info.downloads
    out({ ok: true, ...info, downloadsShort })
  } else if (op === 'carry-into-app') {
    out(await carryIntoApp())
  } else if (op === 'sign-in' && ['open', 'done', 'cancel'].includes(verb)) {
    // Signing in to a site again, in the app (board "App browser panel" 5): its page handed to the person
    // beside Settings; Done notes it as signed in (it leaves "Sign in again"); either way the browser is given back.
    if (verb === 'open') {
      await openForSignIn(`https://${site}/`)
    } else {
      if (verb === 'done') noteSignIn(`https://${site}/`)
      await endSignIn()
    }
    out({ ok: true })
  } else if (op === 'sign-out' && verb) {
    await signOut(verb)
    out({ ok: true })
  } else if (op === 'mode' && (verb === 'inside' || verb === 'window')) {
    // Inside Golaam or in its own window (board 22); a running browser closes, to start the new way.
    await setBrowserMode(verb)
    out({ ok: true, mode: verb })
  } else if (op === 'clean' && (verb === 'on' || verb === 'off')) {
    // Takes effect when the browser next starts; closed now only if nothing is using it (board 19).
    out({ ok: true, clean: verb === 'on', when: await setBrowserClean(verb === 'on') })
  } else if (op === 'forget') {
    await forgetAll()
    out({ ok: true })
  } else if (op === 'idle-close') {
    out({ ok: true, closed: await closeIfIdle() })
  } else if (op === 'chatgpt') {
    // ChatGPT Web's sign-in (board 23) and its row in Accounts & models, as the
    // old Golaam's connections.mjs chatgpt-open/check/cancel did, minus its
    // carrying a sign-in over: golaam-next's browser is its own.
    const host = await import('../src/services/chatgptWeb/browserHost.ts')
    const account = await import('../src/services/chatgptWeb/accountState.ts')
    const { listChatGptWebModels } = await import('../src/services/chatgptWeb/models.ts')
    const browser = await import('../src/services/browser/golaamBrowser.ts')
    const models = state => listChatGptWebModels(state).map(model => model.id)
    if (verb === 'state') {
      const { chatGptWebState } = await import('../src/services/chatgptWeb/models.ts')
      out(await chatGptWebState())
    } else if (verb === 'open') {
      const found = host.findChatGptWebBrowser()
      if (!found) {
        out({ ok: false, error: 'Signing in to ChatGPT needs Google Chrome, Microsoft Edge or Brave, and none was found.' })
      } else if (browser.browserMode() === 'inside') {
        // A tab handed to the user, shown live beside Settings.
        await browser.openForSignIn('https://chatgpt.com/auth/login')
        out({ ok: true, browser: found.name, inside: true })
      } else {
        await host.getChatGptWebBrowserHost().openSignIn()
        out({ ok: true, browser: found.name })
      }
    } else if (verb === 'check') {
      const chatgpt = host.getChatGptWebBrowserHost()
      // The cookie only says when asking is worthwhile; inspectSignIn() is the proof.
      const signIn = (await chatgpt.isRunning()) && (await chatgpt.hasSessionCookie()) ? await chatgpt.inspectSignIn() : undefined
      if (signIn?.signedIn !== true) {
        out({ ok: true, signedIn: false })
      } else {
        const saved = account.writeChatGptWebAccount(signIn.capabilities)
        // Listed in Settings → Browser with the other sites signed in to there (board 24).
        browser.noteSignIn(`https://${browser.CHATGPT_SITE}/`)
        await browser.endSignIn().catch(() => {})
        await chatgpt.hide().catch(() => {})
        out({ ok: true, signedIn: true, models: models(saved) })
      }
    } else if (verb === 'cancel') {
      await browser.endSignIn().catch(() => {})
      const chatgpt = host.getChatGptWebBrowserHost()
      if (await chatgpt.isRunning()) await chatgpt.hide().catch(() => {})
      out({ ok: true })
    } else if (verb.startsWith('tools-')) {
      // ChatGPT's tools (step 3): the user's own tunnel and connector "Golaam Next"
      // (tunnel.ts). The key comes on stdin, never in argv, and is never printed.
      const setup = await import('../src/services/chatgptWeb/tunnelSetup.ts')
      const tunnel = await import('../src/services/chatgptWeb/tunnel.ts')
      const { CHATGPT_CONNECTOR_NAME } = await import('../src/services/chatgptWeb/upstream/config.ts')
      const toolsState = () => {
        const saved = setup.readTunnelSetup()
        return {
          ok: true,
          connector: CHATGPT_CONNECTOR_NAME,
          set: Boolean(saved),
          toolsEnabled: setup.chatGptWebToolsEnabled(),
          // When ChatGPT last listed the connector's tools: proof the connector reaches here.
          connectorSeenAt: setup.lastConnectorDiscovery() ?? null,
        }
      }
      if (verb === 'tools-state') {
        out(toolsState())
      } else if (verb === 'tools-connect') {
        let input = {}
        try { input = JSON.parse(await new Response(process.stdin).text() || '{}') } catch { /* checked below */ }
        const tunnelId = String(input.tunnelId ?? '').trim()
        const key = String(input.key ?? '').trim()
        if (!setup.isTunnelId(tunnelId)) {
          out({ ok: false, error: 'That is not a Tunnel ID: it starts with tunnel_ and has 32 more letters and digits.' })
        } else if (!setup.isOpenAiApiKey(key) && !setup.readTunnelSetup()) {
          out({ ok: false, error: setup.isTunnelId(key) ? 'The key field holds the Tunnel ID, not the API key (sk-…).' : 'That is not an OpenAI API key (it starts with sk-).' })
        } else {
          if (setup.isOpenAiApiKey(key)) setup.saveTunnelKey(key)
          setup.writeTunnelSetup({ version: 1, tunnelId, toolsEnabled: true, connectedAt: new Date().toISOString() })
          let status
          try {
            status = await tunnel.connectTunnel()
          } catch (error) {
            status = { ok: false, detail: error?.message ?? String(error) }
          }
          out({ ...toolsState(), ok: true, running: Boolean(status.ok), detail: status.ok ? 'running' : String(status.detail ?? 'not ready') })
        }
      } else if (verb === 'tools-on' || verb === 'tools-off') {
        const saved = setup.readTunnelSetup()
        if (!saved) out({ ok: false, error: 'No tunnel is set up yet.' })
        else {
          setup.writeTunnelSetup({ ...saved, toolsEnabled: verb === 'tools-on' })
          out(toolsState())
        }
      } else if (verb === 'tools-remove') {
        await tunnel.stopTunnel().catch(() => {})
        setup.clearTunnelSetup()
        out(toolsState())
      } else {
        out({ ok: false, error: `Unknown: chatgpt ${verb}` })
      }
    } else {
      out({ ok: false, error: `Unknown: chatgpt ${verb}` })
    }
  } else if (op === 'allow-site' && verb) {
    // "Always on this site".
    allowSite(verb)
    out({ ok: true })
  } else if (op === 'disallow-site' && verb) {
    // Its undo: "Ask again" in Settings → Browser.
    disallowSite(verb)
    out({ ok: true })
  } else {
    out({ ok: false, error: `Unknown: ${op} ${verb}` })
  }
} catch (error) {
  out({ ok: false, error: error?.message ?? String(error) })
}
process.exit(0)
