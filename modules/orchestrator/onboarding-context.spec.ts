import { describe, expect, it } from 'vitest'
import {
  ONBOARDING_HANDOFF_INSTRUCTION,
  assistedOnboardingActive,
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

describe('handoff opening turn', () => {
  it('asks the agent for ONE short, warm open question — without proposing the website (cbf80678)', () => {
    expect(ONBOARDING_HANDOFF_INSTRUCTION).toMatch(/one question/i)
    expect(ONBOARDING_HANDOFF_INSTRUCTION).toContain('You did it')
    expect(ONBOARDING_HANDOFF_INSTRUCTION).not.toMatch(/suggest your website/)
    expect(ONBOARDING_HANDOFF_INSTRUCTION).not.toMatch(/website|setup/i)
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
