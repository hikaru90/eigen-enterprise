/**
 * A person's @handles and the people a body's @handles name (see notify.ts for the syntax). The rule
 * is published by the co-workers module (modules/coworkers/published/handle.ts, its slug is a
 * co-worker's handle); this re-exports the SDK's byte copy.
 */
export { handlesOf, mentionedIds } from '../../../contracts/sdk/official/published/coworkers/handle'
