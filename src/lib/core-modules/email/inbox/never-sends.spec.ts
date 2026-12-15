import { describe, expect, it } from 'vitest'
import { reachable } from './import-graph'

/**
 * "Die Systeme dürfen niemals automatisch eine E-Mail schreiben" (owner): the job that reads arrived
 * mail has no code path to sending. Every file of Email it can load, and every core file those name
 * directly, is followed through static and dynamic imports (types don't run); none of them may be, or
 * name, a file that sends.
 */

const START = ['src/lib/core-modules/email/inbox/triage-live.ts', 'src/lib/core-modules/email/inbox/triage.ts']
/** Everything that hands a mail to a transport, or wires something that does. */
const SENDS = [
  /^src\/lib\/core-modules\/email\/inbox\/(send|draft-send|live|tools|inbound)\.ts$/,
  /^src\/lib\/core-modules\/email\/(owlery|platform)\//,
  /^src\/lib\/core-modules\/email\/tools\.ts$/,
  /^modules\/index\.ts$/,
  /^src\/lib\/server\/(mail|calendar)\//,
  // The registry can run any tool, email.mail_send included.
  /^src\/lib\/server\/(boot|org\/person-run)\.ts$/,
]

describe('the job that reads arrived mail', () => {
  it('cannot reach anything that sends mail', () => {
    const files = [...reachable(START)]
    expect(files).toContain('src/lib/core-modules/email/inbox/triage-write.ts')
    expect(files).toContain('src/lib/server/llm/llm-client.ts')
    expect(files.filter((f) => SENDS.some((s) => s.test(f)))).toEqual([])
  })

  it('and the check does see a file that sends', () => {
    expect([...reachable(['src/lib/core-modules/email/inbox/draft-send.ts'])]).toContain('src/lib/core-modules/email/inbox/send.ts')
  })
})
