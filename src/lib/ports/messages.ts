/**
 * Ports Messages provides (plan/phase-module-releases.md §11): types only, published by the messages
 * module (modules/messages/published/ports.ts). This re-exports the SDK's byte copy, so the core's
 * co-workers, shell and Calls compile against one definition without importing the module.
 */
export type * from '../../../contracts/sdk/official/published/messages/ports'
