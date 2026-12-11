import type { ContributionStatus } from './types'

/**
 * The central board's vocabulary, shared by server and browser (pure — no server imports). A hub
 * proposal is what one install shared: published by contribute-hub (an official module on the SDK,
 * modules/contribute-hub/published/wire.ts) — no author, no votes per person, no company, only a
 * random install id.
 */

export type { HubProposalDto } from '../../../contracts/sdk/official/published/contribute-hub/wire'

/** The board's statuses in reading order (requested first). */
export const HUB_STATUS_ORDER: readonly ContributionStatus[] = ['requested', 'in_progress', 'shipped', 'declined']
