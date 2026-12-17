// golaam: the "dots" chat (OPENCODE_TRANSCRIPT_STYLE=dots, util/prompt-style.ts): each step
// is "● <name> <detail>" with what came back on "└" lines under it, as the old Golaam
// showed them; an edit's changes and a step's diagnostics stay, indented under it; the
// to-do list is a small rounded box. The words come from util/tool-line.ts.
import type { ToolPart } from "@opencode-ai/sdk/v2"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useTheme } from "../../context/theme"
import { usePathFormatter } from "../../context/path-format"
import { filetype } from "../../util/filetype"
import { toolLine, OUTPUT_LINES, outputLines, type ToolStatus } from "../../util/tool-line"
import { Diagnostics, parseTodos, use } from "./index"

type DotToolProps = {
  input: Record<string, unknown>
  metadata: Record<string, unknown>
  tool: string
  output?: string
  part: ToolPart
}

/** Every tool is drawn as a dot step except these, which keep their own look (helpers, code runs, the model's questions). */
export const isDotTool = (tool: string) => !["task", "execute", "question"].includes(tool)

export function DotTool(props: DotToolProps) {
  return (
    <Show when={props.tool === "todowrite"} fallback={<DotStep {...props} />}>
      <TodoBox {...props} />
    </Show>
  )
}

function DotStep(props: DotToolProps) {
  const { theme, syntax } = useTheme()
  const ctx = use()
  const pathFormatter = usePathFormatter()
  const [expanded, setExpanded] = createSignal(false)
  const status = () => props.part.state.status as ToolStatus
  const error = () => (props.part.state.status === "error" ? props.part.state.error : undefined)
  const line = createMemo(() =>
    toolLine({
      tool: props.tool,
      status: status(),
      input: props.input,
      metadata: props.metadata,
      output: props.output,
      error: error(),
      path: (value) => pathFormatter.format(value),
    }),
  )
  // A command's whole output, when clicked open.
  const result = createMemo(() => {
    const out = typeof props.metadata.output === "string" ? props.metadata.output : ""
    if (expanded() && (props.tool === "bash" || props.tool === "shell")) return outputLines(out, Number.MAX_SAFE_INTEGER)
    return line().result
  })
  const canExpand = () =>
    (props.tool === "bash" || props.tool === "shell") &&
    typeof props.metadata.output === "string" &&
    props.metadata.output.split("\n").length > OUTPUT_LINES + 1
  const dot = () => {
    if (status() === "error") return line().failed && line().result[0] === "Refused" ? theme.textMuted : theme.error
    if (status() === "completed") return theme.success
    if (status() === "running") return theme.warning
    return theme.textMuted
  }
  const diff = () => (typeof props.metadata.diff === "string" ? props.metadata.diff : undefined)
  const filePath = () => (typeof props.input.filePath === "string" ? props.input.filePath : "")

  return (
    <box
      marginTop={1}
      flexShrink={0}
      paddingLeft={1}
      onMouseUp={() => {
        if (canExpand()) setExpanded((value) => !value)
      }}
    >
      <box flexDirection="row">
        <text width={2} fg={dot()} flexShrink={0}>
          {status() === "pending" ? "○" : "●"}
        </text>
        <text flexGrow={1}>
          <span style={{ fg: theme.text, bold: true }}>{line().name}</span>
          <span style={{ fg: theme.textMuted }}>{line().detail ? " " + line().detail : ""}</span>
        </text>
      </box>
      <For each={result()}>
        {(text, index) => (
          <box flexDirection="row" paddingLeft={2}>
            <text width={2} fg={theme.textMuted} flexShrink={0}>
              {index() === 0 ? "└" : ""}
            </text>
            <text flexGrow={1} fg={line().failed && status() === "error" ? (text === "Refused" ? theme.textMuted : theme.error) : theme.textMuted}>
              {text}
            </text>
          </box>
        )}
      </For>
      <Show when={canExpand()}>
        <box paddingLeft={4}>
          <text fg={theme.textMuted}>{expanded() ? "click to fold" : "click for all of it"}</text>
        </box>
      </Show>
      <Show when={props.tool === "edit" && diff()}>
        <box paddingLeft={4} paddingTop={1}>
          <diff
            diff={diff()!}
            view={ctx.tui.diff_style === "stacked" || ctx.width <= 120 ? "unified" : "split"}
            filetype={filetype(filePath())}
            syntaxStyle={syntax()}
            showLineNumbers={true}
            width="100%"
            wrapMode={ctx.diffWrapMode()}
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
      </Show>
      <Show when={(props.tool === "edit" || props.tool === "write") && props.metadata.diagnostics !== undefined}>
        <box paddingLeft={4}>
          <Diagnostics diagnostics={props.metadata.diagnostics} filePath={filePath()} />
        </box>
      </Show>
    </box>
  )
}

/** The to-do list (board 2): a small rounded box; done ones ticked and dim, the rest ready. */
function TodoBox(props: DotToolProps) {
  const { theme } = useTheme()
  const todos = createMemo(() => parseTodos(props.input.todos))
  return (
    <Show when={todos().length}>
      <box
        marginTop={1}
        marginLeft={1}
        border={true}
        borderStyle="single"
        borderColor={theme.borderSubtle}
        paddingLeft={1}
        paddingRight={1}
        alignSelf="flex-start"
        flexShrink={0}
      >
        <text fg={theme.textMuted}>To do</text>
        <For each={todos()}>
          {(todo) => {
            const done = todo.status === "completed"
            const dropped = todo.status === "cancelled"
            const now = todo.status === "in_progress"
            return (
              <text fg={done || dropped ? theme.textMuted : theme.text}>
                <span style={{ fg: done ? theme.success : now ? theme.primary : theme.textMuted }}>
                  {done ? "√" : dropped ? "×" : "○"}
                </span>{" "}
                {todo.content}
              </text>
            )
          }}
        </For>
      </box>
    </Show>
  )
}
