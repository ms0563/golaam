// golaam: does a command line do anything that no program's name shows?
//
// ShellTool asks about each program a line names (tool/shell.ts collect). A line can act without
// naming one: PowerShell's [System.IO.File]::Delete("a"), 'x' > a, $env:PATH = 'b'; Bash's > a,
// export PATH=b. Such a line ran with no question, and "always allow git status" also allowed
// `git status > a`. So the parts a name does not show are read the other way round: what is known
// to be harmless is listed here, and everything else (a new kind of node, a line the reader cannot
// read whole) means the person is asked about the whole line, that one time.
// Harmless never means "safe to run": each program named is still asked about as before.
import type { Node } from "web-tree-sitter"

/** Before a whole line in an ask's patterns, so no "always allow" for a program covers it. */
export const WHOLE_LINE = "whole line: "

type Env = (key: string) => string | undefined

const set = (words: string) => new Set(words.split(/\s+/).filter(Boolean))

const NOWHERE = set("/dev/null /dev/stdout /dev/stderr nul $null")

// ── PowerShell ──────────────────────────────────────────────────────────────

/** Only structure, values and reading. Anything with a condition is in `actsPowerShell`. */
const PS_PLAIN = set(`
  program statement_list statement_block script_block script_block_body script_block_expression empty_statement comment
  pipeline pipeline_chain pipeline_chain_tail redirections
  command command_name command_name_expr path_command_name path_command_name_token command_elements command_parameter command_argument_sep command_invokation_operator
  if_statement elseif_clauses elseif_clause else_clause foreach_statement for_statement for_initializer for_condition for_iterator
  while_statement while_condition do_statement switch_statement switch_condition switch_body switch_clauses switch_clause
  switch_clause_condition switch_parameters try_statement catch_clauses catch_clause catch_type_list finally_clause trap_statement data_statement
  flow_control_statement label label_expression
  function_statement function_name function_parameter_declaration param_block parameter_list script_parameter script_parameter_default
  attribute_list attribute
  assignment_expression left_assignment_expression assignement_operator pre_increment_expression pre_decrement_expression
  post_increment_expression post_decrement_expression
  logical_expression bitwise_expression comparison_expression additive_expression multiplicative_expression format_expression
  range_expression array_literal_expression unary_expression expression_with_unary_operator cast_expression
  comparison_operator format_operator
  argument_list argument_expression_list argument_expression logical_argument_expression bitwise_argument_expression
  comparison_argument_expression additive_argument_expression multiplicative_argument_expression format_argument_expression
  range_argument_expression
  parenthesized_expression sub_expression array_expression hash_literal_expression hash_literal_body hash_entry key_expression
  member_access member_name element_access simple_name
  string_literal verbatim_string_characters expandable_string_literal expandable_here_string_literal verbatim_here_string_characters
  integer_literal decimal_integer_literal hexadecimal_integer_literal real_literal
  type_spec type_name type_identifier array_type_name generic_type_name generic_type_arguments dimension
`)

/** Values: making one from a string only reads the string. A cast to any other type runs its constructor (a StreamWriter opens the file). */
const PS_VALUES = set(`
  string char byte sbyte int int16 int32 int64 uint16 uint32 uint64 long short single float double decimal bigint bool boolean
  void object array hashtable ordered pscustomobject psobject datetime datetimeoffset timespan guid uri version xml ref switch
  regex text.regularexpressions.regex numerics.biginteger
`)

/** Types whose own methods only work a value out. */
const PS_STATIC = new Set([...PS_VALUES, ...set("math convert io.path stringcomparer")])

/** Methods that only read, on whatever has one. Not Replace: a file has one too, and it overwrites. */
const PS_METHODS = set(`
  tostring trim trimstart trimend split startswith endswith contains containskey containsvalue substring tolower toupper
  tolowerinvariant toupperinvariant padleft padright indexof lastindexof tochararray gettype gethashcode equals compareto
  adddays addhours addminutes addseconds addmonths addyears tolocaltime touniversaltime toshortdatestring tolongdatestring
  toshorttimestring tounixtimeseconds
`)

/** Drives a $name:thing can be read from; any other is a file's. */
const PS_READ = set("env global script local private using variable")
const PS_WRITE = set("global script local private")

const children = (node: Node) => node.children.filter((child): child is Node => Boolean(child))
const typeName = (node: Node) =>
  node.text
    .replace(/\s/g, "")
    .replace(/^\[|\]$/g, "")
    .replace(/\[,*\]$/, "")
    .replace(/^System\./i, "")
    .toLowerCase()

/** Is this what an assignment sets? Not what only picks the place: the key in $h[$_.Name] = 1. */
function assigned(node: Node) {
  if (/^(?:pre|post)_(?:in|de)crement_expression$/.test(node.parent?.type ?? "")) return true
  for (let part = node, up = node.parent; up; part = up, up = up.parent) {
    if (up.type === "left_assignment_expression") return true
    if (up.type === "element_access" && up.namedChild(0)?.id !== part.id) return false
    if (
      /^(?:member_access|parenthesized_expression|sub_expression|invokation_expression|command|statement_list)$/.test(
        up.type,
      )
    )
      return false
  }
  return false
}

/** `>` written against a word (dir>a, 2>a) is a redirect the reader leaves inside the word. */
function redirectsInWord(text: string) {
  const bare = text.replace(/`./gs, "")
  if (!bare.includes(">")) return false
  return !/^(?:[\d*]>&\d|[\d*]?>>?\$null)$/i.test(bare)
}

function actsPowerShell(node: Node): boolean {
  switch (node.type) {
    case "variable":
    case "braced_variable": {
      const name = node.text.replace(/^[$@]\{?|\}$/g, "")
      const drive = /^([^:]+):(?!:)/.exec(name)?.[1].toLowerCase()
      const written =
        assigned(node) || (node.parent?.type === "foreach_statement" && node.parent.namedChild(0)?.id === node.id)
      if (written) return (!!drive && !PS_WRITE.has(drive)) || /(?:^|:)PSDefaultParameterValues$/i.test(name)
      return !!drive && !PS_READ.has(drive)
    }
    // Setting something of an object can reach the disk: (Get-Item a).IsReadOnly = $false.
    case "member_access":
      return assigned(node)
    case "invokation_expression": {
      const [owner] = node.namedChildren
      const name = node.namedChildren.find((child) => child?.type === "member_name")
      if (!owner || name?.namedChildCount !== 1 || name.namedChild(0)?.type !== "simple_name") return true
      const method = name.text.toLowerCase()
      if (children(node).some((child) => child.type === "::"))
        return owner.type !== "type_literal" || !PS_STATIC.has(typeName(owner))
      return !PS_METHODS.has(method)
    }
    case "type_literal":
      // [Environment]::NewLine only reads; a method of a type is judged above, by its call.
      if (node.parent?.type === "member_access" || node.parent?.type === "invokation_expression") return false
      return !PS_VALUES.has(typeName(node))
    case "redirection": {
      const file = node.namedChildren.find((child) => child?.type === "redirected_file_name")
      return !!file && !NOWHERE.has(file.text.trim().toLowerCase())
    }
    case "redirected_file_name":
    case "merging_redirection_operator":
    case "file_redirection_operator":
      return false
    case "generic_token":
      return redirectsInWord(node.text) || /(?<!`)\$\(/.test(node.text)
    case "command_name":
      if (node.namedChildCount === 0 && redirectsInWord(node.text)) return true
      return false
    default:
      return !PS_PLAIN.has(node.type)
  }
}

// ── Bash, zsh and cmd (all read as Bash) ────────────────────────────────────

const SH_PLAIN = set(`
  program command command_name word number string string_content raw_string ansi_c_string translated_string concatenation comment
  brace_expression expansion simple_expansion special_variable_name variable_name subscript regex extglob_pattern array
  command_substitution process_substitution arithmetic_expansion parenthesized_expression binary_expression unary_expression
  postfix_expression ternary_expression test_command test_operator
  redirected_statement file_descriptor heredoc_redirect heredoc_start heredoc_body heredoc_content heredoc_end herestring_redirect
  for_statement c_style_for_statement while_statement do_group if_statement elif_clause else_clause case_statement case_item
  function_definition compound_statement subshell pipeline list negated_command variable_assignments
`)

const SH_READ = /^\/dev\/(?:null|zero|stdin|random|urandom|fd\/\d+)$/

/** A program sees a variable set on its own only when it is in the environment already; IFS changes the line itself. */
const shared = (name: string, env: Env) => name === "IFS" || env(name) !== undefined

function actsShell(node: Node, env: Env): boolean {
  switch (node.type) {
    case "file_redirect": {
      const operator = children(node).find((child) => /[<>]/.test(child.type))?.type ?? ""
      const to = node.namedChildren.filter((child) => child?.type !== "file_descriptor").at(-1)
      if (operator.endsWith("-")) return false
      if (!to) return true
      // /dev/tcp/host/port is a connection, not a file.
      if (operator.startsWith("<")) return to.text.startsWith("/dev/") && !SH_READ.test(to.text)
      if (operator.endsWith("&") && to.type === "number") return false
      return !NOWHERE.has(to.text.toLowerCase())
    }
    case "variable_assignment": {
      // `A=1 git status`: the ask names it whole already.
      if (node.parent?.type === "command") return false
      const name = node.namedChild(0)
      if (!name || shared(name.type === "subscript" ? (name.namedChild(0)?.text ?? "") : name.text, env)) return true
      // Words kept to be run later: x='$(rm a)'; echo ${x@P}
      return node.namedChildren.some(
        (child) =>
          /^(?:raw_string|ansi_c_string|array)$/.test(child?.type ?? "") && /\$\(|`|\\[xuU0-7]/.test(child?.text ?? ""),
      )
    }
    case "unset_command":
      return node.namedChildren.some((child) => shared(child?.text ?? "", env))
    case "for_statement":
      return shared(node.namedChildren.find((child) => child?.type === "variable_name")?.text ?? "IFS", env)
    case "expansion":
      return /@P\}$/.test(node.text)
    case "declaration_command": {
      // export, and the flags that share a variable or point it at another, reach the programs after it.
      const words = node.text.trim().split(/\s+/)
      if (!/^(?:local|declare|typeset|readonly)$/.test(words[0])) return true
      return words.slice(1).some((word) => /^[-+]/.test(word) && !/^-[aAirlu]+$/.test(word))
    }
    default:
      return !SH_PLAIN.has(node.type)
  }
}

/**
 * The PowerShell reader stops at spellings people use all day: Select-Object Name, Length; 1MB; --x=1; { }.
 * A line it could not read is read once more with those evened out. Only a comma, an equals sign, a size's
 * letters or a backslash goes: nothing that acts can be hidden by it, and what runs is the line itself.
 */
export function readable(line: string) {
  return line
    .replace(/(?<![\w.])(\d+(?:\.\d+)?)[kmgtp]b\b/gi, "$1")
    .replace(/\{(\s*)\}/g, "{0$1}")
    .replace(/(?<=\s--?[A-Za-z][\w-]*)=(?=\S)/g, " ")
    .replace(/(?<=\s)--(?=\s|$)/g, "__")
    .replace(/(?<=\$(?:env:)?\w+)\\(?=[\w.*])/gi, " ")
    .replace(/(?<=(?:^|[\s,])[A-Za-z_*?~][^\s,;|(){}'"$@`<>]*),\s*/g, " ")
}

/** A shell and its reader disagree here on where words end, so an order could hide between: “ ” are quotes to PowerShell, ' is none to cmd. */
const MISREAD = { ps: /[\u2018-\u201f]/, cmd: /['^`$]/ }

/** True when the line does, or may do, something beyond the programs it names: it is asked about whole. */
export function actsUnnamed(root: Node, ps: boolean, env: Env, cmd = false): boolean {
  if (root.hasError || (ps && MISREAD.ps.test(root.text)) || (cmd && MISREAD.cmd.test(root.text))) return true
  const left: Node[] = [root]
  for (let node = left.pop(); node; node = left.pop()) {
    if (!node.isNamed) continue
    if (ps ? actsPowerShell(node) : actsShell(node, env)) return true
    left.push(...children(node))
  }
  return false
}
