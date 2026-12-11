/**
 * A co-worker's @handle (plan/phase-ai-coworkers.md §6): structure, safe on the client and the
 * server. Published by the co-workers module (modules/coworkers/published/handle.ts) so official
 * modules (Messages) read the same rule; this re-exports the SDK's byte copy.
 */
export {
  COWORKER_EMAIL_DOMAIN,
  coworkerEmail,
  coworkerSlugFromEmail,
  mentionHandleOf,
  mentionNamesOf,
} from '../../../contracts/sdk/official/published/coworkers/handle'
