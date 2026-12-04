/**
 * Assisted onboarding facts. The scripted first run (admin account, email, AI
 * provider) ends with ONE agent-written greeting (the hand-off). Round 5
 * (owner, 2026-12-04): no onboarding context block rides along on chat turns
 * any more — it made the assistant bring up the website and other setup on
 * its own. Website founding runs only as the journey a person starts
 * themselves (welcome wizard, website.found_company); website.skip_founding
 * stays reachable through ee.
 */

export type OnboardingFacts = {
  /** The scripted first run (welcome boot sequence) is finished or skipped. */
  welcomeCompleted: boolean
  adminAccount: boolean
  /** Company email delivery is configured. */
  email: boolean
  /** The conversing user has an AI provider connected. */
  aiProvider: boolean
  /**
   * The website step: never opened / journey running / done (journey completed,
   * or the company already has a website) / skipped by the owner.
   */
  website: 'not_started' | 'in_progress' | 'done' | 'skipped'
}

/** Resolves the onboarding facts for the person the turn acts as (their member id). */
export type OnboardingFactsResolver = (personId: string) => Promise<OnboardingFacts | null>

/** The hand-off greeting is due: the scripted setup ended and the website step was never opened. */
export function assistedOnboardingActive(facts: OnboardingFacts): boolean {
  return facts.welcomeCompleted && facts.website === 'not_started'
}

/**
 * The hidden trigger for the agent's FIRST turn after the scripted setup.
 * The owner's words set the spirit; the agent phrases it.
 */
export const ONBOARDING_HANDOFF_INSTRUCTION = [
  '(The owner just finished the first-run steps and is now looking at the chat. This is not their message — open the conversation.)',
  'Open with ONE short, warm message ending in one question, in this spirit:',
  '"You did it — your company is set up and you’re its admin. What would you like to do first?"',
  'Propose nothing yourself: wait for what the owner wants.',
].join('\n')

/**
 * Website progress: the latest website-founding journey row's status (null =
 * never opened), whether the owner skipped the step, and whether the company
 * already has a website (a public page, or an app deployed from a connected
 * repository). Structure only — no model.
 */
export function websiteStatusFrom(input: {
  journey: 'active' | 'completed' | 'abandoned' | null
  skipped: boolean
  existingSite: boolean
}): OnboardingFacts['website'] {
  const journey = journeyProgressFrom(input.journey)
  if (journey !== 'not_started') return journey
  if (input.existingSite) return 'done'
  if (input.skipped) return 'skipped'
  return 'not_started'
}

/** The founding journey's own progress from its latest row's status (null = never opened). */
export function journeyProgressFrom(
  latest: 'active' | 'completed' | 'abandoned' | null,
): 'not_started' | 'in_progress' | 'done' {
  if (latest === 'active') return 'in_progress'
  if (latest === 'completed') return 'done'
  // Never opened, or abandoned (stale spec): the journey is still to do.
  return 'not_started'
}
