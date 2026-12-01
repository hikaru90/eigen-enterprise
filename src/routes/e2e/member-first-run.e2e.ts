import { expect, test } from './e2e-test'
import postgres from 'postgres'
import type { CompanyOwnerSwap } from './company-owner'
import { joinAsInvitedMember } from './member-first-run-helpers'
import { waitForHydration } from './test-helpers'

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

let _sql: postgres.Sql | null = null
const sql = () => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))
let owner: CompanyOwnerSwap | null = null
test.afterAll(async () => {
  await owner?.restore()
  owner = null
  await _sql?.end()
})

test('invite → profile → the member first-run → the brain’s chat with its seeded welcome', async ({ browser }) => {
  test.setTimeout(process.env.E2E_SHOW ? 0 : 180_000)

  const joined = await joinAsInvitedMember(browser, sql)
  owner = joined.owner
  const { ownerCtx, ownerName, bCtx, b, bEmail, bFirst } = joined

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
  await expect(b.getByTestId('member-welcome-inviter')).toHaveText(`${ownerName} invited you.`)
  await expect(b.getByRole('heading', { name: 'Your team' })).toBeVisible()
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
