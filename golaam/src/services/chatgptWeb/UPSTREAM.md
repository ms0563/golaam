# ChatGPT Web — what is ported, and how to keep it current

Golaam's `chatgptweb` provider drives chatgpt.com in a real browser, signed in
to the user's own ChatGPT account. The browser automation is a **port** of
[miuuyy/codex-chatgpt-web](https://github.com/miuuyy/codex-chatgpt-web) (MIT,
© miuuyy), which does the same thing for OpenAI's Codex app.

It is a port and not a reimplementation on purpose. That code encodes months
of measurements against a DOM that changes without notice: which element is
the composer, how to tell a finished answer from a paused one, how many
characters the composer accepts, how Luna's free tier budgets a message.
Rebuilding it from a reading would look identical until the first case it
missed — the lesson `.golaam/commands/golaam.md` records from the studio work.

## Layout

| Path | Owner | What it is |
|---|---|---|
| `upstream/*.ts` | **generated** | Upstream files with Golaam's patches applied. Never hand-edit. |
| `upstream/LICENSE` | upstream | Their MIT licence, word for word (MIT asks for it in every copy). Ships with the port. |
| `upstream/config.ts` | Golaam | Replaces upstream's `src/config.ts`: Golaam's data folder, connector name. |
| `upstream/token-estimate.ts` | Golaam | Conservative estimator instead of the `tiktoken` WebAssembly package. |
| `upstream/compaction.ts` | Golaam | The two helpers `prompt.ts` needs from upstream's `responses/compaction.ts`. |
| `*.ts` beside this file | Golaam | Browser host, conversation mapping, checkpoints, the provider adapter. |

`scripts/sync-chatgptweb-upstream.mjs` produces `upstream/`. (golaam-next: the script is `golaam/scripts/`, run from `golaam/`; ported 2026-10-01 with two changes, its place and the sign-in messages, which name Settings > Accounts & models instead of /login.) Its patch list is
the complete record of how Golaam's copy differs from upstream's.

## Bringing upstream fixes over

```
git -C <codex-chatgpt-web> pull
node scripts/sync-chatgptweb-upstream.mjs <codex-chatgpt-web>
git diff -- src/services/chatgptWeb/upstream
```

Then run the gate (`bun test src web-ui`, `node scripts/typecheck-baseline.mjs`,
`bun run build`). If a patch no longer matches, the script stops and names it:
upstream moved the code that patch depends on. Re-anchor that one patch against
the new upstream text — do not edit the generated file to get past it.

## What Golaam changes, and why

**Browser ownership.** Upstream drives either its Electron launcher's embedded
browser (over a descriptor, a tab lease, a helper process and a heartbeat) or
a Chrome it launches from exported cookies — a path it supports on macOS only.
Golaam has neither. It keeps one dedicated browser profile running and attaches
over CDP (`browserHost.ts`); the worker receives a `ChatGptBrowserContextHost`
and opens and closes tabs in it. Everything launcher-shaped is removed: the
lease, the helper client, surface rebinding after a stalled probe, and the
storage-state refresh (the profile keeps its own cookies). A stalled probe
while the answer is being written is waited out instead, as the answer loop
waits out its other read faults (8 in a row): failing the turn at the first
5-second stall made the whole answer start over (the user, 2026-11-10: "Trying
again, try 3" for 6 minutes). Before the message is accepted a stalled probe
still fails the turn: nothing is lost there. The browser runs in a window placed off every screen (upstream hides
its Electron views the same way, for the same reason: a hidden renderer stops
painting), started on Windows through WMI so it never takes the keyboard focus.

That browser is **Golaam's own** (boards 23–24): the same profile the Browser
tool uses (`~/.golaam/browser/profile`), so the user signs in to ChatGPT where
they sign in to every other site, and Golaam-Web shows it live beside the chat,
the way upstream's launcher embeds its browser. Where upstream gives each task
a view of its own that keeps drawing while hidden, Golaam gives each new chat a
window of its own (`newChatPage`, on Windows), so it is never a tab stuck behind
another. ChatGPT's tabs are its own; the
Browser tool touches only the tabs it lists as Golaam's (`browser/tabs.json`),
and one rule closes the browser for both. ChatGPT Web's old profile of its own
is read once, to carry the sign-in over (`carrySignIn.ts`).

**Retained chats.** Upstream's launcher lease keeps one tab per Codex task and
sends only the suffix after the last answer. Golaam's stand-in is
`retainedChats.ts`: four patches let a turn run in a tab it is handed
(`retainedPage`, reusing upstream's own continuation path) and hand a fresh tab
back instead of closing it (`onPageRetained`). A tab is reused only when
Golaam's history still begins with exactly what that chat holds. Tool turns
continue their chat too: the Golaam connector, attached by the chat's first
message, stays with the whole chat, so a follow-up reaches it unmentioned —
upstream's own "retained" attachment mode. (Mentioning it again does not work:
once a chat has the app, ChatGPT's @-menu no longer lists it. Seen live.)

**Tools.** Upstream's connector (`Codex Native2`) exposes Codex's harness
through a broker socket owned by its daemon. Golaam's connector is its own
four-tool MCP server (`mcpServer.ts`) that finds the owning Golaam process per
call (`toolBridge.ts`), and hands each call to Golaam's query loop as an
ordinary `tool_use`. Tools that only look (Read, Glob, Grep…) run through
`golaam_tool_read`, annotated read-only; everything else through
`golaam_tool_call`. With one "destructive, open-world" tool for everything,
ChatGPT's safety layer blocked plain Reads; the read-only tool it lets through.
ChatGPT caches a connector's tool list, so a plugin made before
`golaam_tool_read` needs its Refresh button pressed once (Settings → Plugins →
Golaam). Where upstream abandons a call at 90 seconds, Golaam
answers "still running" and ChatGPT waits again with `golaam_tool_wait`, so a
permission prompt or a long build is never cut off.

**Identity.** The connector ChatGPT attaches in tool mode is named `Golaam`
(upstream: `Codex Native2`), so the composer mention is `@golaam`. Text shown
to the user or to the model says Golaam where upstream says Codex. Transport
tags such as `<codex_context_json>` are left as they are: they are delimiters,
not names, and renaming them would only widen the diff.

**Luna checkpoints.** Upstream stores rolling checkpoints keyed by Codex's
Responses wire (turn ids stamped on input items). Golaam keeps the marker,
schema, stream splitter and hash, and replaces the store with
`lunaCheckpoints.ts`, keyed by Golaam's own session.

**A page slow to come alive.** Upstream 5 reported any failure to find the
composer as "login is expired or the Temporary Chat surface is unavailable";
upstream 6 stops renaming it. Golaam reloads once first (right after the
browser starts, ChatGPT's page took over 30 s to come alive, and the next
message worked), then says it is signed out only when ChatGPT shows its Log in
button, and otherwise passes on the real reason.

**A reply that is only a number.** ChatGPT's Markdown makes "16." a list
numbered from 16 with one empty item, so the number is the list's marker, not
text: innerText read it as nothing and Turndown dropped the blank list, and the
turn "completed without a final answer" (every "What's 2+2?"). An answer with
no text at all now reads its list numbers, and a blank numbered list keeps
them. Upstream 6 has the same gap.

**Think with tools.** Upstream 5.0.4 clicked ChatGPT's Think button and then
attached the connector (it worked on the user's account, 2026-09-07); 5.0.5
moved to "/think" after the connector (upstream issue #357), and 6.1.2 keeps
that. On 2026-09-28 "/think" cleared the connector's pill, and a Think
switched on first — by "/think" or by the button — was switched off again when
the pill was attached. Golaam uses the button, then checks Think is still on
after the pill, and otherwise stops with a plain message (use Luna, or turn
tools off for Think) rather than send a Think turn without Think. Retained
chats keep upstream's path.

**Token counting.** Upstream counts with `tiktoken`'s o200k encoder. Golaam
estimates, deliberately high: the numbers are checked against measured
ChatGPT ceilings, and over-counting fails early with a clear message where
under-counting would be rejected by ChatGPT after the message was sent.

## Moving to v6 (golaam-next, 2026-10-01)

67 of the 69 patches applied to v6.1.3 as they were. Two were re-anchored:
the launcher imports now end before `CHATGPT_WEB_BIGGER_CONTEXT_MULTIPLIER`,
and the slow-page reload moved into v6's `prepareChatSurface` (v6 dropped the
"login is expired" renaming and checks the session properly; the reload once
still helps a slow page). New, for v6:

- **Four more upstream files** the worker imports: `model-selection.ts`
  (5.6 or 6 in ChatGPT's picker), `ui-labels.ts`, `skill-attachments.ts`,
  `limits.ts`.
- **Save chats in ChatGPT** (`useSavedChats`): in the config, never set, so
  turns stay Temporary Chats as before.
- **The launcher's Limits receipts**: no launcher here; the receipt is a
  resolved promise and `trackUsage` is never on.
- **Models by family and level.** A v6 route is a family (GPT-5.6 Luna, Sol
  Instant, Sol, Pro, GPT-6 Pro) with levels chosen per message. Golaam-Web
  has one picker, so `models.ts` lists each family and level as one id
  (`gpt-5.6-sol-high`, `gpt-6-pro`), passes the level to upstream's route,
  and the provider passes the route's family (GPT-5.6 Pro and GPT-6 Pro share
  a backend mode). Pre-6.0 ids (`luna`, `medium`, …) still resolve.
- **Extra High**: the account check now reports whether the plan offers it;
  the account record keeps it (a record from before reads as no).

## Moving to 6.1.8+ (golaam-next, 2026-10-13)

Why now: a long chat froze ChatGPT's page five times ("DOM observation did not
respond within 5000ms") and the user got no answer. Upstream #806 found the
cause (ChatGPT's own Markdown link parser loops on history JSON holding many
code fences) and sends backticks as ```; a Golaam test proves it on
Golaam's path. `sync-chatgptweb-upstream.mjs --check` now lists every patch
that no longer matches, writing nothing. Of ~70 patches, four were re-anchored:

- the launcher import block now ends before `CHATGPT_LUNA_BROWSER_INPUT_TOKEN_BUDGET`
  (which moved to `chatgpt-web-models.ts`; `models.ts` and `provider.ts` import
  it from there);
- the number-only reply fallback moved to upstream's new text reader
  (`markdownText` over detached copies): list markers are still not text;
- Think with tools: upstream now presses the Think button first and checks it
  after the pill, as Golaam did, so only Golaam's wording for a Think switched
  off is left;
- the slow-page reload once wraps the wait that now takes the turn's signal.

New: `attachment-upload.ts`, `browser-response-structure.ts`,
`browser-diagnostic-history.ts`, `domino.d.ts` (markdown.ts parses with
`@mixmark-io/domino` 2.2.0, now a direct dependency), and one more launcher
call removed (a tool approval reported to the launcher). The model list
follows upstream: Luna is named "Luna"; paid plans also get GPT-6 Sol.

## Moving to 6.2.0 (golaam-next, 2026-11-24)

11 releases (v6.1.8 to v6.2.0). Why: ChatGPT's new inline model picker (six
effort positions, the exact Sol row, model and effort checked before Send),
Think's renamed icon, up to 10 minutes for a late final answer, rich text in
the sent message no longer read as a changed message (#886), a saved draft
replaced before a new prompt (#977), Mermaid no longer holding the end (#974),
stream diagnostics, and GPT-6.2 Sol (family "6.2", Instant / Medium / High /
Extra High where the plan has it; paid plans list it first).

Ten patches no longer matched; re-anchored:

- prompt.ts names the connector from the config now ("the selected plugin");
  three "Codex Native" lines are neutral upstream and lost their patch, the
  rest say Golaam (plus "Codex runtime" and "Codex approval flow", left
  unpatched since v6.1.3);
- the launcher import block now ends before the transport budget import;
  "the remaining payload is the current Codex turn" moved to
  `transport-budget.ts`;
- Think with tools: upstream now attaches the connector first, then presses
  Think and checks the pill and an empty draft survived (attaching resets
  Think on Free plans); only Golaam's words for that check failing remain;
- the slow-page reload once wraps the wait now followed by "composer-ready".

**Temporary Chats.** 6.1.9+ asks `useTemporaryChats` (on unless set false)
where 6.1.8 asked `useSavedChats`. Golaam's config block replaces upstream's,
so it sets `useTemporaryChats: true`; left out, every Golaam turn would have
been saved in the user's ChatGPT history. A test holds it.

**Compaction restore.** 6.1.13+ puts back a task that Codex's own server
dropped while compacting, from checkpoints that server remembers
(`compaction-continuation.ts`, keyed by Codex's turn ids in `environment.ts`).
Golaam compacts in its own engine and records no such checkpoint, so upstream
would return the messages unchanged; a patch does exactly that and the two
Codex-only modules stay out.

New files, as they are: `composer.ts`, `model-picker.ts`, `turns.ts`,
`observations.ts` (upstream's `src/chatgpt-ui/`, flat here),
`transport-budget.ts`, `stream-diagnostics.ts`, `browser-interaction-state.ts`,
`browser-user-message.ts`. `config.ts` gains `ZERO_RISK_CHATGPT_CONNECTOR_NAME`
(upstream's manual mode, never on in Golaam). New user-facing words that named
the launcher or Codex setup now say what to do in Golaam (sign in to ChatGPT
Web again under Settings > Accounts & models, which reads the plan's models).
Upstream dropped its Temporary Chat welcome-dialog dismissal; Golaam's sign-in
check stops calling it too. Golaam's side: `browserHost.ts` takes the composer
selector from `composer.ts` and the Temporary Chat address from
`chatGptNewChatUrl(true)`; `provider.ts` counts a continuation's largest
message with `measureChatGptWebTransport`.

**Signed out, said at once (2026-11-24).** An expired sign-in sends a new chat
to ChatGPT's sign-in address (`/auth/login?next=…`, "Continue with Google /
Apple / phone"), which has no "Log in" button. The slow-page patch and the
sign-in check (`browserHost.ts inspectSignIn`) now both ask `../signedOut.ts`
(the `/auth/…` address, or the Log in button) and say Golaam's signed-out words
at once, before the reload too. Before, the turn failed as "ChatGPT composer is
unavailable", which OpenCode retries as "Provider is overloaded".

## Moving to 6.2.2 (golaam-next, 2026-12-11)

Two patch releases (v6.2.1, v6.2.2), regenerated by the script with no patch
re-anchored. They bring: GPT-5.6 picked again after ChatGPT renamed its row
"GPT-5.6" and, on some plans, moved it under a collapsed "Older models" group,
or put a translated retirement notice under its name (an explicit "GPT-5.6
Sol" row still comes first); a menu row chosen with the keyboard when a popover
covers it (#1022); a message ChatGPT rejects as too long and then cancels is
said at once, in any language, not after 60 s (#1037); image previews matched
when ChatGPT adds a timestamp to the name (#1000) or turns a PNG or JPEG into
WebP (#1034).

Not taken, on purpose: upstream's "compaction never splits an emoji" (#1036)
is in its `src/responses/compaction.ts`, Codex's own compaction; Golaam
compacts in its engine and its `compaction.ts` does no such cut. Codex
Desktop's working-directory recovery stays in `environment.ts`, which is
Codex-only and not ported. Pro compaction's smaller uploads (#1020) are mostly in upstream's
`usage.ts`, which Golaam does not port (its own `../usage.ts` estimates); only
its `transport-budget.ts` part came. `../upstreamFixes.test.ts` holds #1034 and #1037
(ported from upstream's tests; red on 6.2.0).

## Current source

`e32d398` (v6.2.2). The header of every generated file names the commit it
came from.
