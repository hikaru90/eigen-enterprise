import { apiKeysOf } from 'eigen-sdk/official'
import { websiteContext } from '../context'

/** The env name an app reads its sealed mail key from (docs: GET /docs/send-mail.md). */
export const MAIL_KEY_ENV = 'EE_API_KEY'

/**
 * The mail-only API key behind "Allow this app to send email". Minted with
 * "Can send mail" on and MCP off, so the app can send mail and nothing else.
 * The raw key exists once, on the way to ee's sealed store; here only its hash.
 */
export type AppMailKeys = {
  mint(input: { userId: string; name: string }): Promise<{ id: string; raw: string }>
  revoke(id: string): Promise<void>
}

/** The core's API keys (ctx.apiKeys), read at call time: the module loads without a database. */
export function dbAppMailKeys(): AppMailKeys {
  return {
    mint: (input) => apiKeysOf(websiteContext()).mintMailKey(input),
    revoke: (id) => apiKeysOf(websiteContext()).revoke(id),
  }
}
