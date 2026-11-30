import type { HubProposalDto } from '$lib/contribute/hub-types'
import type { ContributionStatus } from '$lib/contribute/types'

/**
 * Ports of the central Contribute board (modules/contribute-hub, a static core module): types only.
 *
 * `contribute-hub.board`: what every install shared, for the "All installs" tab on /contribute and
 * `allInstalls` of contribute.list. The module is off everywhere but the central board's install,
 * so there the port is unavailable (port_unavailable): this install is not the central board.
 */
export type ContributeHubBoard = {
  /** The shared proposals in these statuses (the same read as contribute_hub.list). */
  list(statuses: readonly ContributionStatus[]): Promise<HubProposalDto[]>
}
