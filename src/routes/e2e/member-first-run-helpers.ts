import { expect, type Browser, type BrowserContext, type Page } from './e2e-test'
import { becomeCompanyOwner, type CompanyOwnerSwap } from './company-owner'
import { completeProfileStepInUi, profileNames, registerUser, waitForHydration } from './test-helpers'

/**
 * The member first-run's setup, shared by its journey (member-first-run.e2e.ts)
 * and its screenshot run (member-welcome-shots.e2e.ts): an owner with the mock
 * gateway as the company's brain invites Bea; Bea joins with a passkey and
 * completes the profile step — and lands on `/`, where the first-run begins.
 */

// Must match the mock gateway port playwright's webServer starts (playwright.config.ts).
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`

export type JoinedMember = {
  owner: CompanyOwnerSwap
  ownerCtx: BrowserContext
  ownerName: string
  bCtx: BrowserContext
  b: Page
  bEmail: string
  bFirst: string
}

async function addVirtualAuthenticator(context: BrowserContext, page: Page): Promise<void> {
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
}

/** The owner connects the company's provider (the mock gateway) through the server contract. */
async function connectProvider(page: Page): Promise<void> {
  const saved = await page.request.post('/api/onboarding/provider', {
    data: {
      provider: 'endpoint',
      baseUrl: GATEWAY_BASE_URL,
      apiKey: `e2e-key-${Date.now()}`,
      modelChat: 'mock-chat-model',
      modelEmbedding: 'mock-embed-model',
    },
  })
  expect(saved.status()).toBe(200)
}

export async function joinAsInvitedMember(
  browser: Browser,
  sql: () => import('postgres').Sql,
  options: { reducedMotion?: 'reduce' } = {},
): Promise<JoinedMember> {
  // ── The owner: signs up, becomes the owner, connects the brain, invites Bea ──
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await ownerCtx.grantPermissions(['clipboard-read', 'clipboard-write'])
  const o = await ownerCtx.newPage()
  const ownerName = `Olga Owner ${Date.now().toString(36)}`
  const { email: ownerEmail } = await registerUser(ownerCtx, o, { emailDomain: 'test.eigenlabs.dev', profile: profileNames(ownerName) })
  const owner = await becomeCompanyOwner(ownerEmail)
  await sql()`
    insert into user_preference (user_id, welcome_completed_at)
    select id, now() from "user" where email = ${ownerEmail}
    on conflict (user_id) do update set welcome_completed_at = now()`
  await connectProvider(o)

  const bEmail = `member-first-run-${Date.now()}@kindred-e2e.example`
  const bName = `Bea Newcomer ${Date.now().toString(36)}`
  const bFirst = profileNames(bName).firstName
  await o.goto('/settings/members')
  await waitForHydration(o)
  await o.locator('#invite-email').fill(bEmail)
  await o.locator('#invite-role').selectOption('member')
  await o.getByRole('button', { name: 'Create invite link' }).click()
  await expect(o.getByTestId('invite-link')).toContainText(bEmail)
  await o.waitForFunction(() => document.body.dataset.eigenHydrated === 'true')
  await o.getByTestId('invite-link-copy').click()
  await expect(o.getByTestId('invite-link-copy')).toHaveText('Copied')
  const inviteUrl = await o.evaluate(() => navigator.clipboard.readText())

  // ── Bea joins: name, passkey, profile — then home, not Messages ──
  const bCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options })
  const b = await bCtx.newPage()
  await addVirtualAuthenticator(bCtx, b)
  await b.goto(inviteUrl)
  await waitForHydration(b)
  await b.locator('#invite-name').fill(bName)
  await b.getByTestId('invite-join').click()
  await expect(b.getByTestId('invite-passkey-step')).toBeVisible()
  await b.getByTestId('invite-create-passkey').click()
  await b.waitForURL((u) => !u.pathname.startsWith('/invite'), { timeout: 30_000 })
  await expect(b).toHaveURL(/\/welcome\/profile\?next=%2F$/)
  await completeProfileStepInUi(b, profileNames(bName))

  return { owner, ownerCtx, ownerName, bCtx, b, bEmail, bFirst }
}
