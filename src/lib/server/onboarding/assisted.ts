import { desc, eq } from 'drizzle-orm'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { getDb } from '$lib/server/db'
import { companyOnboarding } from '$lib/server/db/company.schema'
import { githubAppLinks } from '$lib/server/db/github.schema'
import { kernelJourneys } from '$lib/server/db/journey.schema'
import { llmActiveProvider, userPreference } from '$lib/server/db/schema'
import { websiteContent } from '$lib/server/db/website.schema'
import { companyMail } from '$lib/server/mail'
import { WEBSITE_FOUNDING_JOURNEY } from '../../../../modules/orchestrator/brain'
import {
  websiteStatusFrom,
  type OnboardingFacts,
} from '../../../../modules/orchestrator/onboarding-context'

/**
 * DB-backed assisted-onboarding facts for the conversing human (wired by
 * boot.ts into the orchestrator runtime). Read-only; fails loud on DB errors.
 * Null when there is no human (principal-attributed turns).
 */
export async function onboardingFactsFor(
  llmUserId: string | undefined,
): Promise<OnboardingFacts | null> {
  if (!llmUserId) return null
  const db = getDb()
  const [pref] = await db
    .select({ welcomeCompletedAt: userPreference.welcomeCompletedAt })
    .from(userPreference)
    .where(eq(userPreference.userId, llmUserId))
    .limit(1)
  // eigenEnterprise Mail: no keys, but the step is done only once there is a sender address (a domain first).
  const emailConfigured = await companyMail().isConfigured()
  const [active] = await db
    .select({ provider: llmActiveProvider.provider })
    .from(llmActiveProvider)
    .where(eq(llmActiveProvider.userId, llmUserId))
    .limit(1)
  const [journey] = await db
    .select({ status: kernelJourneys.status })
    .from(kernelJourneys)
    .where(eq(kernelJourneys.kind, WEBSITE_FOUNDING_JOURNEY.kind))
    .orderBy(desc(kernelJourneys.createdAt))
    .limit(1)
  return {
    welcomeCompleted: pref?.welcomeCompletedAt != null,
    adminAccount: await isUserAdmin(llmUserId),
    email: emailConfigured,
    aiProvider: active !== undefined,
    website: websiteStatusFrom({
      journey: journey?.status ?? null,
      skipped: await websiteFoundingSkipped(),
      existingSite: await companyHasWebsite(),
    }),
  }
}

/** The owner skipped the website step (website.skip_founding). */
export async function websiteFoundingSkipped(): Promise<boolean> {
  const [row] = await getDb()
    .select({ skippedAt: companyOnboarding.websiteSkippedAt })
    .from(companyOnboarding)
    .where(eq(companyOnboarding.id, 'company'))
    .limit(1)
  return row?.skippedAt != null
}

/**
 * The company already has a website: a public page on the built-in site, or
 * an app deployed from a connected repository (a site hosted as an app).
 */
async function companyHasWebsite(): Promise<boolean> {
  const db = getDb()
  const [page] = await db
    .select({ id: websiteContent.id })
    .from(websiteContent)
    .where(eq(websiteContent.visibility, 'public'))
    .limit(1)
  if (page) return true
  const [app] = await db.select({ workload: githubAppLinks.workload }).from(githubAppLinks).limit(1)
  return app !== undefined
}

/** Records the company's skip of the website step; the first skip stays. */
export async function skipWebsiteFounding(principalId: string): Promise<void> {
  await getDb()
    .insert(companyOnboarding)
    .values({ id: 'company', websiteSkippedAt: new Date(), websiteSkippedBy: principalId })
    .onConflictDoNothing({ target: companyOnboarding.id })
}
