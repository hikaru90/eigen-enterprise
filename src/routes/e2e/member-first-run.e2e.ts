import { expect, test, type BrowserContext, type Page } from './e2e-test'
import postgres from 'postgres'
import { becomeCompanyOwner, type CompanyOwnerSwap } from './company-owner'
import { completeProfileStepInUi, profileNames, registerUser, waitForHydration } from './test-helpers'

/**
 * The member first-run (plan/member-first-run.md): invite → join → passkey →
 * profile → `/` → the member welcome (the owner's own boot opening: orb +
 * "Hello, {name}.") → two lines → the team (who invited them, the people here)
 * → stay reachable (Later) → the company brain's chat, opened on its seeded,
 * deterministic welcome (no LLM call). Then never again.
 *
 * E2E_SHOW=1 pauses (Playwright Inspector) right when the member welcome
 * starts, so a person can watch and click through it in the headed browser.
 */

const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!DATABASE_URL, 'DATABASE_URL not set — the journey makes its owner in the test DB')

// Must match the mock gateway port playwright's webServer starts (playwright.config.ts).
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v1`

let _sql: postgres.Sql | null = null
const sql = () => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))
let owner: CompanyOwnerSwap | null = null
test.afterAll(async () => {
  await owner?.restore()
  owner = null
  await _sql?.end()
})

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
      provider: 'openrouter',
      baseUrl: GATEWAY_BASE_URL,
      apiKey: `e2e-key-${Date.now()}`,
      modelChat: 'mock-chat-model',
      modelEmbedding: 'mock-embed-model',
    },
  })
  expect(saved.status()).toBe(200)
}

test('invite → profile → the member first-run → the brain’s chat with its seeded welcome', async ({ browser }) => {
  test.setTimeout(process.env.E2E_SHOW ? 0 : 180_000)

  // ── The owner: signs up, becomes the owner, connects the brain, invites Bea ──
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await ownerCtx.grantPermissions(['clipboard-read', 'clipboard-write'])
  const o = await ownerCtx.newPage()
  const ownerName = `Olga Owner ${Date.now().toString(36)}`
  const { email: ownerEmail } = await registerUser(ownerCtx, o, { emailDomain: 'test.eigenlabs.dev', profile: profileNames(ownerName) })
  owner = await becomeCompanyOwner(ownerEmail)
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
  const bCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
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

  // ── The member first-run on `/` ──
  await expect(b).toHaveURL(/\/(\?|$)/)
  const welcome = b.getByTestId('member-welcome')
  await expect(welcome).toBeVisible({ timeout: 15_000 })
  await waitForHydration(b)
  if (process.env.E2E_SHOW) {
    // A person watches and clicks through it in the headed browser; resume ends the run.
    console.log('[member-first-run] E2E_SHOW: paused at the member welcome (Playwright Inspector open)')
    await b.pause()
    await bCtx.close()
    await ownerCtx.close()
    return
  }

  // The owner's own opening (boot-opening.svelte): the orb, then "Hello, {name}." — the name is known, never asked.
  await expect(b.getByTestId('boot-orb')).toBeVisible()
  await expect(b.getByText(`Hello, ${bFirst}.`)).toBeVisible({ timeout: 10_000 })
  await expect(b.getByRole('textbox')).toHaveCount(0)
  // No company onboarding chrome: no owner Skip, no app shell yet.
  await expect(b.getByTestId('skip-onboarding')).toHaveCount(0)
  await expect(b.getByTestId('assistant-panel')).toHaveCount(0)

  // The two lines, one at a time, then the team.
  await expect(b.getByText(/^Welcome/)).toBeVisible({ timeout: 10_000 })
  await welcome.getByTestId('member-welcome-continue').click()
  await expect(b.getByText(/live here — and a company brain/)).toBeVisible()
  await welcome.getByTestId('member-welcome-continue').click()
  const team = b.getByTestId('member-welcome-team')
  await expect(team).toBeVisible()
  await expect(b.getByText(`${ownerName} invited you. These are the people here:`)).toBeVisible()
  await expect(team.getByText(ownerName)).toBeVisible()

  // Stay reachable: offered, never a gate — Later goes on.
  await welcome.getByTestId('member-welcome-continue').click()
  await expect(b.getByTestId('member-welcome-reachable')).toBeVisible()
  await expect(b.getByText('So nothing slips past you —')).toBeVisible()
  await welcome.getByTestId('member-welcome-continue').click()

  // ── Handoff: the brain's chat, opened on its fixed welcome ──
  const panel = b.getByTestId('assistant-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  await expect(panel.getByText(`Welcome, ${bFirst}.`, { exact: false })).toBeVisible({ timeout: 15_000 })
  await expect(panel.getByText('What are we working on right now?', { exact: false })).toBeVisible()
  await expect(welcome).toHaveCount(0)

  const [bRow] = await sql()`select id from "user" where email = ${bEmail}`
  const seeded = await sql()`
    select m.role, m.content from chat_message m join chat_session s on s.id = m.session_id
    where s.user_id = ${bRow!.id} and s.mode = 'default'`
  expect(seeded).toHaveLength(1)
  expect(seeded[0]).toMatchObject({ role: 'assistant' })
  const [pref] = await sql()`select welcome_completed_at from user_preference where user_id = ${bRow!.id}`
  expect(pref?.welcome_completed_at).not.toBeNull()

  // Never again: `/` is the dashboard now, and the welcome was seeded once.
  await b.goto('/')
  await waitForHydration(b)
  await expect(b.getByTestId('member-welcome')).toHaveCount(0)
  const after = await sql()`
    select count(*)::int as n from chat_message m join chat_session s on s.id = m.session_id where s.user_id = ${bRow!.id}`
  expect(after[0]!.n).toBe(1)

  await bCtx.close()
  await ownerCtx.close()
})
