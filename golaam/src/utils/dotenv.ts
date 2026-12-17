// golaam-next's key file, for the code ported from the old Golaam (Telegram's
// bot token). The old Golaam kept its keys in the checkout's .env; golaam-next
// keeps them in its own home (<home>/.env, golaam/keys/store.mjs, the file
// Settings > Keys writes), read with the same rules.
import { join } from 'node:path'
import { getConfigHomeDir } from '../../engines/home.ts'
import { parseDotenv as parse } from '../../keys/store.mjs'

export function parseDotenv(contents: string): Record<string, string> {
  return parse(contents) as Record<string, string>
}

/** golaam-next's key file (the old name, which pointed at the checkout's .env). */
export function repoDotenvPath(): string {
  return join(getConfigHomeDir(), '.env')
}
