// The browser's watchdog, as its own process (watchdog.ts): started detached
// by whatever connects to golaam-next's browser first, as
//   bun watchdog-main.ts --home <ChatGPT Web's home>
// The old Golaam ran it as `golaam --chatgptweb-watchdog`; golaam-next has no
// such build, so it gets this entry instead.
import { runChatGptWebWatchdog } from './watchdog.ts'

await runChatGptWebWatchdog(process.argv.slice(2))
process.exit(0)
