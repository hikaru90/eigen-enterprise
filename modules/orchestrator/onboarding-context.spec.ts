import { describe, expect, it } from 'vitest'
import {
  ONBOARDING_HANDOFF_INSTRUCTION,
  ONBOARDING_SKIP_WEBSITE_TOOL,
  ONBOARDING_START_WEBSITE_MARKER,
  assistedOnboardingActive,
  onboardingContextBlock,
  replyStartsWebsite,
  stripOnboardingMarkers,
  websiteStatusFrom,
  type OnboardingFacts,
} from './onboarding-context'

const facts = (over: Partial<OnboardingFacts> = {}): OnboardingFacts => ({
  welcomeCompleted: true,
  adminAccount: true,
  email: true,
  aiProvider: true,
  website: 'not_started',
  ...over,
})

describe('assisted onboarding — when the agent takes over', () => {
  it('is active once the scripted setup ended and the website is not started', () => {
    expect(assistedOnboardingActive(facts())).toBe(true)
  })

  it('is inactive before the scripted setup ended (the wizard still owns the screen)', () => {
    expect(assistedOnboardingActive(facts({ welcomeCompleted: false }))).toBe(false)
  })

  it('is inactive once the website journey is running or done (the journey drives)', () => {
    expect(assistedOnboardingActive(facts({ website: 'in_progress' }))).toBe(false)
    expect(assistedOnboardingActive(facts({ website: 'done' }))).toBe(false)
  })

  it('is inactive once the owner skipped the website (it never comes back)', () => {
    expect(assistedOnboardingActive(facts({ website: 'skipped' }))).toBe(false)
  })
})

describe('onboarding context block', () => {
  it('states what is done: admin account, email, AI provider', () => {
    const block = onboardingContextBlock(facts(), 'Ask for the company name (one short answer).')
    expect(block).toContain('[company onboarding context]')
    expect(block).toContain('[/company onboarding context]')
    expect(block).toMatch(/admin account: done/)
    expect(block).toMatch(/company email: done/)
    expect(block).toMatch(/AI provider: done/)
  })

  it('never pushes the website: no agenda, the website only when the owner asks (cbf80678)', () => {
    const block = onboardingContextBlock(facts(), 'Ask for the company name (one short answer).')
    expect(block).not.toMatch(/Next, in order/)
    expect(block).not.toMatch(/offer stays open/)
    expect(block).toMatch(/Never suggest, offer or ask about the website/)
    expect(block).toMatch(/only when the owner asks for it/)
  })

  it('reports email honestly when it was skipped', () => {
    expect(onboardingContextBlock(facts({ email: false }), 'q')).toMatch(/company email: not set up/)
  })

  it('carries the start protocol: exact marker + the journey’s first question', () => {
    const block = onboardingContextBlock(facts(), 'Ask for the company name (one short answer).')
    expect(block).toContain(ONBOARDING_START_WEBSITE_MARKER)
    expect(block).toContain('Ask for the company name (one short answer).')
  })

  it('carries the skip protocol: declining or an existing website → the skip tool', () => {
    const block = onboardingContextBlock(facts(), 'q')
    expect(block).toContain(ONBOARDING_SKIP_WEBSITE_TOOL)
  })
})

describe('handoff opening turn', () => {
  it('asks the agent for ONE short, warm open question — without proposing the website (cbf80678)', () => {
    expect(ONBOARDING_HANDOFF_INSTRUCTION).toMatch(/one question/i)
    expect(ONBOARDING_HANDOFF_INSTRUCTION).toContain('You did it')
    expect(ONBOARDING_HANDOFF_INSTRUCTION).not.toMatch(/suggest your website/)
    expect(ONBOARDING_HANDOFF_INSTRUCTION).toMatch(/Do not suggest the website/)
  })
})

describe('start marker protocol (exact token, no heuristics)', () => {
  it('detects only the exact marker', () => {
    expect(replyStartsWebsite(`Great — what’s your company called?\n${ONBOARDING_START_WEBSITE_MARKER}`)).toBe(true)
    expect(replyStartsWebsite('Sure, let us start with the website.')).toBe(false)
  })

  it('strips the marker from the user-facing reply', () => {
    expect(stripOnboardingMarkers(`Great.\n${ONBOARDING_START_WEBSITE_MARKER}`)).toBe('Great.')
  })
})

describe('websiteStatusFrom', () => {
  const none = { journey: null, skipped: false, existingSite: false } as const
  it('maps the latest journey status to website progress', () => {
    expect(websiteStatusFrom(none)).toBe('not_started')
    expect(websiteStatusFrom({ ...none, journey: 'abandoned' })).toBe('not_started')
    expect(websiteStatusFrom({ ...none, journey: 'active' })).toBe('in_progress')
    expect(websiteStatusFrom({ ...none, journey: 'completed' })).toBe('done')
  })

  it('a website the company already has counts as done', () => {
    expect(websiteStatusFrom({ ...none, existingSite: true })).toBe('done')
    expect(websiteStatusFrom({ ...none, journey: 'abandoned', existingSite: true })).toBe('done')
  })

  it('a skip by the owner ends the step; a running journey still drives', () => {
    expect(websiteStatusFrom({ ...none, skipped: true })).toBe('skipped')
    expect(websiteStatusFrom({ ...none, skipped: true, journey: 'active' })).toBe('in_progress')
  })
})
