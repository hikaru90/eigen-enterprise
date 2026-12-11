/**
 * The wire contract between a box and the module hub (plan/phase-upgrades-u2.md §6.2). It lives in the
 * SDK (contracts/sdk/official/module-hub-wire.ts), so the hub module (on the SDK) reaches it without the
 * core; the box's publish client, the mock hub and the core's specs keep importing it from here.
 */
export * from '../../../contracts/sdk/official/module-hub-wire'
