import type { WikiEntityResolver } from './types'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'

/**
 * The stub entity resolver (plan/phase-brain-wiki.md W3): entity keys from the reporter's own
 * structured hints, never from the text. `projectId` (a company-visible Memory project,
 * canonical_entity) → `project:<id>`. People in `userIds` bind to no page here: a person page is
 * code-built and no item ever writes to it (§3.1). The company graph (W2) replaces this with its
 * company-scope entity resolution; the compiler takes any WikiEntityResolver.
 */
export const hintEntityResolver: WikiEntityResolver = {
  async entityKeys(item: BrainQueueItem): Promise<string[]> {
    return item.entityHints?.projectId ? [`project:${item.entityHints.projectId}`] : []
  },
}
