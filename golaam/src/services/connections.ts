// golaam-next's key file for the code ported from the old Golaam (Telegram's
// bot token): the old services/connections.ts wrote the checkout's .env; here
// it is golaam-next's own (<home>/.env, golaam/keys/store.mjs, the store
// Settings > Keys uses), so a key saved here is the same key everywhere.
import { getConfigHomeDir } from '../../engines/home.ts'
import { createKeyStore } from '../../keys/store.mjs'

/** Save a key (the old name). */
export function upsertEnvVar(name: string, value: string): Promise<void> {
  return createKeyStore({ home: getConfigHomeDir() }).set(name, value)
}

/** Remove a key (the old name). Removing one that is not there is fine. */
export function removeEnvVar(name: string): Promise<void> {
  return createKeyStore({ home: getConfigHomeDir() }).remove(name)
}
