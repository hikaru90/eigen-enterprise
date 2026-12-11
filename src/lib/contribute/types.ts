/**
 * The board's vocabulary: published by contribute-hub (an official module on the SDK,
 * modules/contribute-hub/published/wire.ts); re-exported here for the core. The Make a wish board's
 * own types (ContributionDto, the length limits) live in the contribute module (modules/contribute/types.ts).
 */
export {
  CONTRIBUTION_AREAS,
  CONTRIBUTION_KINDS,
  CONTRIBUTION_STATUSES,
  OPEN_STATUSES,
  type ContributionArea,
  type ContributionKind,
  type ContributionStatus,
} from '../../../contracts/sdk/official/published/contribute-hub/wire'
