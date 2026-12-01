import { expect, test, type Page } from './e2e-test'
import postgres from 'postgres'
import path from 'node:path'
import type { CompanyOwnerSwap } from './company-owner'
import { joinAsInvitedMember } from './member-first-run-helpers'
import { waitForHydration } from './test-helpers'

/**
 * Design review shots of the member first-run (not part of the gate): every
 * act — boot, hello, the two lines, team, stay reachable, the handoff into the
 * brain's chat — at 1280×900 and 390×844, light and dark, as
 * `<act>-<width>-<theme>.png` in MEMBER_WELCOME_SHOTS (a directory). The
 * first-run is reset in the test DB between sizes/themes. Reduced motion, so
 * no shot catches a transition half-way.
 */

const SHOTS = process.env.MEMBER_WELCOME_SHOTS?.trim()
const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!SHOTS || !DATABASE_URL, 'MEMBER_WELCOME_SHOTS (and DATABASE_URL) not set — design shots only')

let _sql: postgres.Sql | null = null
const sql = () => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))
let owner: CompanyOwnerSwap | null = null
test.afterAll(async () => {
  await owner?.restore()
  owner = null
  await _sql?.end()
})

const SIZES = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const
const THEMES = ['light', 'dark'] as const

test('member welcome — every act, both sizes, both themes', async ({ browser }) => {
  test.setTimeout(600_000)
  const joined = await joinAsInvitedMember(browser, sql, { reducedMotion: 'reduce' })
  owner = joined.owner
  const { b, bEmail, bFirst } = joined
  const [bRow] = await sql()`select id from "user" where email = ${bEmail}`
  const userId = bRow!.id as string
  // The team act as a real company shows it: a position on the org chart, and the
  // initials path (the test's uploaded profile picture is a gradient PNG).
  await sql()`update "user" set avatar_sha256 = null where id = (select id from "user" where role = 'owner')`
  await sql()`
    insert into org_position (user_id, title, updated_by) select id, 'Managing Director', id from "user" where role = 'owner'
    on conflict (user_id) do update set title = excluded.title`

  for (const size of SIZES) {
    for (const theme of THEMES) {
      // A fresh first arrival: no stamp, no seeded chat, the panel closed.
      await sql()`update user_preference set welcome_completed_at = null where user_id = ${userId}`
      await sql()`delete from chat_session where user_id = ${userId}`
      await b.setViewportSize(size)
      await b.evaluate((t) => {
        localStorage.setItem('theme-preference', t)
        sessionStorage.clear()
        for (const k of Object.keys(localStorage)) if (k.includes('assistant')) localStorage.removeItem(k)
      }, theme)
      const shot = (act: string) =>
        b.screenshot({ path: path.join(SHOTS!, `${act}-${size.width}-${theme}.png`) })

      await b.goto('/')
      const opening = b.getByTestId('boot-opening')
      await expect(opening).toHaveAttribute('data-act', 'boot')
      await shot('boot')
      await waitForHydration(b)
      await expect(opening).toHaveAttribute('data-act', 'hello', { timeout: 10_000 })
      await expect(b.getByText(`Hello, ${bFirst}.`)).toBeVisible()
      await shot('hello')
      await opening.getByRole('button').click()
      const next = b.getByTestId('member-welcome-continue')
      await expect(next).toBeVisible()
      await shot('lines-1')
      await next.click()
      await expect(b.getByText(/live here — and a company brain/)).toBeVisible()
      await shot('lines-2')
      await next.click()
      await expect(b.getByTestId('member-welcome-team')).toBeVisible()
      await shot('team')
      await next.click()
      await expect(b.getByTestId('member-welcome-reachable')).toBeVisible()
      await shot('reachable')
      await next.click()
      await expectPanel(b, bFirst)
      await shot('handoff')
    }
  }
})

async function expectPanel(b: Page, first: string): Promise<void> {
  const panel = b.getByTestId('assistant-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  await expect(panel.getByText(`Welcome, ${first}.`, { exact: false })).toBeVisible({ timeout: 15_000 })
}
