/**
 * The company wiki in a turn (plan/phase-brain-wiki.md §4.2, W4): the wiki's overview page and
 * index (budgeted, src/lib/server/brain/wiki/turn-context.ts) prepended to the turn's input by
 * JourneyAwareAgentRuntime, after the connected-repos block. The persona prompt is fixed when the
 * harness opens, so live data rides on the input like the other context blocks.
 *
 * The orchestrator never imports the wiki: the composition root (src/lib/server/boot.ts) injects
 * this port when `AppBootOptions.brainTurnContext` is 'wiki'. Production turns don't carry it yet
 * (the owner picks the default at W6); the eval's wiki and hybrid arms set it.
 */

/** The block for a turn of `personId` (read as them), or null when the wiki has no page. */
export type WikiTurnContextPort = (personId: string) => Promise<string | null>
