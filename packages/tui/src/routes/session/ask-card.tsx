// golaam: the ask card of the Golaam look (OPENCODE_TRANSCRIPT_STYLE=dots): a rounded
// box with "<App> wants to <what>" in its border, what exactly (a command on its own, a
// path, an edit's changes), the model's own note dimmed, and three numbered answers:
// once, always (until the app restarts), or no and say what to do instead. ↑↓ or 1-3 to
// choose, enter to answer, esc for a plain no. A tool's own card (askCard: Golaam's "send an
// email") has no "always": its second answer is a plain no. Words: util/ask-words.ts.
import { createStore } from "solid-js/store"
import { For, Show, type JSX } from "solid-js"
import { useTheme } from "../../context/theme"
import { useTuiConfig } from "../../config"
import { filetype } from "../../util/filetype"
import { OPENCODE_BASE_MODE, useBindings } from "../../keymap"
import type { AskWords } from "../../util/ask-words"

/** once / always: yes; tell: no, and say what to do instead; no: a plain no (esc). */
export type AskAnswer = "once" | "always" | "tell" | "no"
type Listed = "once" | "always" | "no" | "tell"

export function AskCard(props: {
  app: string
  words: AskWords
  answers: { once: string; always?: string; no?: string; reject: string }
  body?: JSX.Element
  onAnswer: (answer: AskAnswer) => void
}) {
  const { theme } = useTheme()
  const tuiConfig = useTuiConfig()
  const [store, setStore] = createStore({ selected: 0 })
  const order = (): Listed[] => ["once", props.answers.always !== undefined ? "always" : "no", "tell"]
  const move = (by: number) => setStore("selected", (i) => (i + by + order().length) % order().length)
  const label = (answer: Listed) =>
    answer === "once" ? props.answers.once : answer === "always" ? (props.answers.always ?? "") : answer === "no" ? (props.answers.no ?? "No") : props.answers.reject

  useBindings(() => ({
    mode: OPENCODE_BASE_MODE,
    commands: [
      {
        name: "app.exit",
        title: "Answer no",
        category: "Permission",
        run() {
          props.onAnswer("no")
        },
      },
    ],
    bindings: [
      { key: "up", desc: "Previous answer", group: "Permission", cmd: () => move(-1) },
      { key: "k", desc: "Previous answer", group: "Permission", cmd: () => move(-1) },
      { key: "down", desc: "Next answer", group: "Permission", cmd: () => move(1) },
      { key: "j", desc: "Next answer", group: "Permission", cmd: () => move(1) },
      { key: "1", desc: props.answers.once, group: "Permission", cmd: () => props.onAnswer("once") },
      { key: "2", desc: label(order()[1]), group: "Permission", cmd: () => props.onAnswer(order()[1]) },
      { key: "3", desc: props.answers.reject, group: "Permission", cmd: () => props.onAnswer("tell") },
      { key: "return", desc: "Answer", group: "Permission", cmd: () => props.onAnswer(order()[store.selected]) },
      { key: "escape", desc: "Answer no", group: "Permission", cmd: () => props.onAnswer("no") },
      ...tuiConfig.keybinds.get("app.exit"),
    ],
  }))

  return (
    <box
      marginTop={1}
      border={true}
      borderStyle="single"
      borderColor={props.words.lead ? theme.warning : theme.accent}
      title={` ${props.words.lead ? props.words.lead + ": " : ""}${props.app} wants to ${props.words.what} `}
      titleAlignment="left"
      paddingLeft={1}
      paddingRight={1}
      flexShrink={0}
    >
      <box flexDirection="column" flexShrink={0}>
        {/* A tool's own card: its lines (an email's To, Subject, From) above its body. */}
        <For each={props.words.lines ?? []}>{(line) => <text fg={theme.text}>{line}</text>}</For>
        <Show when={(props.words.lines ?? []).length > 0 && props.words.code}>
          <box height={1} />
        </Show>
        <Show when={props.words.code}>
          <box backgroundColor={theme.backgroundPanel} paddingLeft={1} paddingRight={1}>
            <text fg={theme.text}>{props.words.code}</text>
          </box>
        </Show>
        <Show when={props.words.detail}>
          <text fg={theme.text}>{props.words.detail}</text>
        </Show>
        <For each={props.words.patterns ?? []}>{(pattern) => <text fg={theme.text}>{"- " + pattern}</text>}</For>
        <Show when={props.words.note}>
          <text fg={theme.textMuted}>{props.words.note}</text>
        </Show>
        {props.body}
      </box>
      <box flexDirection="column" paddingTop={1} flexShrink={0}>
        <For each={order()}>
          {(answer, index) => (
            <box
              flexDirection="row"
              backgroundColor={index() === store.selected ? theme.backgroundElement : undefined}
              onMouseOver={() => setStore("selected", index())}
              onMouseUp={() => props.onAnswer(answer)}
            >
              <text width={3} flexShrink={0} fg={theme.textMuted}>
                {" " + (index() + 1)}
              </text>
              <text flexGrow={1} flexShrink={1} fg={index() === store.selected ? theme.primary : theme.text}>
                {(index() === store.selected ? "› " : "  ") + label(answer)}
              </text>
            </box>
          )}
        </For>
      </box>
      <text fg={theme.textMuted} paddingTop={1} paddingBottom={0}>
        ↑↓ or 1–3 to choose · enter to answer · esc for no
      </text>
    </box>
  )
}

/** An edit's changes on the card, at their own height (up to a dozen rows, then how many more). */
export function EditPreview(props: { diff: string; filePath: string }) {
  const { theme, syntax } = useTheme()
  const changed = () => props.diff.split("\n").filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---)/.test(line)).length
  return (
    <Show when={props.diff} fallback={<text fg={theme.textMuted}>No changes to show</text>}>
      <box maxHeight={12} overflow="hidden" flexShrink={0}>
        <diff
          diff={props.diff}
          view="unified"
          filetype={filetype(props.filePath)}
          syntaxStyle={syntax()}
          showLineNumbers={true}
          width="100%"
          wrapMode="word"
          fg={theme.text}
          addedBg={theme.diffAddedBg}
          removedBg={theme.diffRemovedBg}
          contextBg={theme.diffContextBg}
          addedSignColor={theme.diffHighlightAdded}
          removedSignColor={theme.diffHighlightRemoved}
          lineNumberFg={theme.diffLineNumber}
          lineNumberBg={theme.diffContextBg}
          addedLineNumberBg={theme.diffAddedLineNumberBg}
          removedLineNumberBg={theme.diffRemovedLineNumberBg}
        />
      </box>
      <Show when={changed() > 10}>
        <text fg={theme.textMuted}>{"… " + (changed() - 10) + " more changed lines"}</text>
      </Show>
    </Show>
  )
}
