// golaam-next's ChatGPT connector, as its own process (mcpServer.ts): OpenAI's
// tunnel-client starts it for each connector session, as
//   bun mcp-main.ts --home <ChatGPT Web's home>
// (tunnel.ts connectorCommand). stdout is the MCP channel: nothing else writes to it.
import { runChatGptWebMcpServer } from './mcpServer.ts'

await runChatGptWebMcpServer(process.argv.slice(2))
