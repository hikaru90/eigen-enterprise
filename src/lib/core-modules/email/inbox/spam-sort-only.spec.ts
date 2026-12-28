import { describe, expect, it } from 'vitest'
import { reachable } from './import-graph'

/**
 * "The process that sorts emails can never do something. It can only sort email." (owner,
 * 2026-12-15). Every file the spam sorter can load is on this list, and nothing else: no chat model
 * (llm-client), no tool registry, no job queue, no sending, no drafts, no triage. A new import into
 * the sorter fails here until someone has looked at what it lets the sorter do.
 */

const SORTER = ['src/lib/core-modules/email/inbox/spam.ts', 'src/lib/core-modules/email/inbox/spam-live.ts']

const ALLOWED = [
  // The sorter, its closed question and the mail as data.
  'src/lib/core-modules/email/decision-kinds.ts',
  'src/lib/core-modules/email/inbox/mail-for-model.ts',
  'src/lib/core-modules/email/inbox/payer.ts',
  'src/lib/core-modules/email/inbox/spam-live.ts',
  'src/lib/core-modules/email/inbox/spam.ts',
  // The store it reads the mail from and sorts with (SpamDeps hands over four reads and sortToSpam).
  'src/lib/core-modules/email/inbox/db-store.ts',
  'src/lib/core-modules/email/inbox/store.ts',
  'src/lib/core-modules/email/inbox/types.ts',
  // The folder labels in types.ts are words in the person's language (Paraglide messages): text, no reach.
  'src/lib/paraglide/messages.js',
  'src/lib/server/db/auth-db.ts',
  'src/lib/server/db/auth.schema.ts',
  'src/lib/server/db/email.schema.ts',
  'src/lib/server/db/execute-rows.ts',
  'src/lib/server/db/inbox.schema.ts',
  'src/lib/server/db/index.ts',
  // Its write tells open pages that what is unread changed: the channel's and topic's names, no content.
  'src/lib/server/live/hub.ts',
  'contracts/sdk/official/live.ts',
  // A mail sorted into Spam leaves the interaction ledger, as every move does.
  'src/lib/core-modules/email/inbox/interactions-live.ts',
  'src/lib/core-modules/email/inbox/interactions.ts',
  'src/lib/server/interactions/live.ts',
  'src/lib/server/interactions/types.ts',
  // The decision model: a closed-set answer, nothing else (decide → llm-decide).
  'src/lib/server/decisions/decide.ts',
  'src/lib/server/decisions/kind.ts',
  'src/lib/server/llm/company-provider.ts',
  'src/lib/server/llm/errors.ts',
].sort()

describe('the spam sorter', () => {
  it('can load exactly the files on its list', () => {
    expect([...reachable(SORTER)].sort()).toEqual(ALLOWED)
  })

  it('and the check does see what a wider job loads', () => {
    const triage = [...reachable(['src/lib/core-modules/email/inbox/triage-live.ts'])]
    expect(triage).toContain('src/lib/server/llm/llm-client.ts')
    expect(triage.filter((f) => !ALLOWED.includes(f)).length).toBeGreaterThan(0)
  })
})
