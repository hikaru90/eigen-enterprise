import { expect, test, type Browser, type Page } from './e2e-test'
import postgres from 'postgres'
import { registerUser, waitForHydration } from './test-helpers'

/**
 * P-4: the Roadmap is a Memory project. Memory → Projects lists the company's
 * Roadmap first, flagged with its Roadmap badge (Projects GTD S2: the pinned
 * card is gone, the Roadmap leads the company projects); it opens as a board
 * (planned · in progress · shipped) of the project's tasks. The migrated
 * roadmap is there (the legacy rows moved into the owner's Memory). An admin
 * adds an item, starts it, ships it and edits it; a member sees the same board
 * read-only. Screenshots go to MEMORY_ROADMAP_SHOTS (default
 * test-results/memory-roadmap).
 */

const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!DATABASE_URL, 'DATABASE_URL not set — the journey prepares its users in the test DB')

const SHOTS = process.env.MEMORY_ROADMAP_SHOTS ?? 'test-results/memory-roadmap'
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`

let _sql: postgres.Sql | null = null
const sql = (): postgres.Sql => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))
const emails: string[] = []
let itemTitle = ''

test.afterAll(async () => {
  if (itemTitle) await sql()`delete from thought where normalized_text like ${`${itemTitle}%`}`
  for (const email of emails)
    await sql()`update "user" set role = 'member' where email = ${email} and role = 'admin'`
  await _sql?.end()
})

/**
 * The Roadmap's row in Company projects (list view): the one row whose label is "Roadmap" — it
 * carries the label and the Roadmap badge, both the exact text "Roadmap".
 */
function roadmapRow(page: Page) {
  return page
    .getByTestId('projects-list')
    .getByTestId('project-row')
    .filter({ has: page.getByText('Roadmap', { exact: true }) })
}

/** A signed-in person past the first-run flows; `admin` promotes a member to admin. */
async function signIn(browser: Browser, role: 'admin' | 'member'): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } })
  const page = await context.newPage()
  const { email } = await registerUser(context, page, { emailDomain: 'test.eigen' })
  emails.push(email)
  if (role === 'admin')
    await sql()`update "user" set role = 'admin' where email = ${email} and role = 'member'`
  await sql()`update "user" set onboarding_completed = true where email = ${email}`
  const saved = await page.request.post('/api/onboarding/provider', {
    data: {
      provider: 'endpoint',
      baseUrl: GATEWAY_BASE_URL,
      apiKey: `e2e-key-${Date.now()}`,
      modelChat: 'mock-chat-model',
      modelEmbedding: 'mock-embed-model',
    },
  })
  expect(saved.status()).toBeLessThan(500)
  return page
}

test('Memory → Projects → Roadmap: listed first, migrated, add · start · ship · edit; members read', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const admin = await signIn(browser, 'admin')

  await test.step('Projects lists the Roadmap first, flagged', async () => {
    // The list view (the board is the default since 2026-12-20).
    await admin.goto('/m/memory/projects?view=list')
    await expect(admin.getByTestId('memory-tab-projects')).toHaveAttribute('aria-current', 'page')
    const row = roadmapRow(admin)
    // Exactly one: the company's Roadmap (the owner's system project), whoever looks.
    await expect(row).toHaveCount(1)
    // Flagged: the label and the Roadmap badge.
    await expect(row.getByText('Roadmap', { exact: true })).toHaveCount(2)
    // First: no project is listed before it in its GTD group.
    await expect(row.locator('xpath=preceding-sibling::li')).toHaveCount(0)
    await admin.screenshot({ path: `${SHOTS}/1-projects-roadmap-first.png`, fullPage: true })
    // A row opens in place (owner 2026-12-20); its Open link is the project's entity id, and the
    // Roadmap system project redirects to its board.
    await waitForHydration(admin)
    await row.getByRole('button', { expanded: false }).first().click()
    await expect(row.getByRole('button', { expanded: true })).toHaveCount(1)
    await row.getByRole('link', { name: /^Open/ }).click()
    await expect(admin).toHaveURL(/\/m\/memory\/projects\/roadmap$/)
  })

  const planned = admin.getByTestId('roadmap-planned')
  const inProgress = admin.getByTestId('roadmap-in-progress')
  const shipped = admin.getByTestId('roadmap-shipped')

  await test.step('the board holds the migrated roadmap', async () => {
    await expect(admin).toHaveTitle(/^Roadmap · Projects · /)
    await expect(admin.getByTestId('memory-tab-projects')).toHaveAttribute('aria-current', 'page')
    await expect(admin.getByRole('heading', { level: 2, name: 'Roadmap' })).toBeVisible()
    await expect(admin.getByTestId('roadmap-system-badge')).toBeVisible()
    await expect(planned.getByRole('heading', { name: /Planned/ })).toBeVisible()
    await expect(shipped.getByText('Founding journey')).toBeVisible()
    await admin.screenshot({ path: `${SHOTS}/2-board.png`, fullPage: true })
  })

  itemTitle = `Invoice reminders ${Date.now()}`
  await test.step('add an item to Planned', async () => {
    await admin.getByTestId('roadmap-add-open').click()
    const addForm = admin.getByTestId('roadmap-add-form')
    await addForm.getByLabel('Title').fill(itemTitle)
    await addForm.getByLabel('Details').fill('Nudge customers a week before due.')
    await addForm.getByLabel('Kind').selectOption('fix')
    await admin.screenshot({ path: `${SHOTS}/3-add.png`, fullPage: true })
    await addForm.getByRole('button', { name: 'Add to planned' }).click()
    const card = planned.getByTestId('roadmap-item').filter({ hasText: itemTitle })
    await expect(card).toBeVisible()
    await expect(card).toContainText('fix')
    await expect(card).toContainText('Nudge customers a week before due.')
  })

  await test.step('start it, then ship it (survives a reload)', async () => {
    await planned
      .getByTestId('roadmap-item')
      .filter({ hasText: itemTitle })
      .getByRole('button', { name: 'Start' })
      .click()
    const started = inProgress.getByTestId('roadmap-item').filter({ hasText: itemTitle })
    await expect(started).toBeVisible()
    await expect(planned.getByText(itemTitle)).toHaveCount(0)
    await admin.reload()
    // Hydrated before the next click: on the server-rendered page 'Mark shipped' posts natively and
    // reloads, and 'Edit' (a client toggle) then does nothing until the app takes over (flaked under full-run load).
    await waitForHydration(admin)
    await expect(inProgress.getByText(itemTitle)).toBeVisible()
    await started.getByRole('button', { name: 'Mark shipped' }).click()
    const done = shipped.getByTestId('roadmap-item').filter({ hasText: itemTitle })
    await expect(done).toBeVisible()
    await expect(done).toContainText(/Shipped \S+/)
    await expect(inProgress.getByText(itemTitle)).toHaveCount(0)
  })

  await test.step('edit it', async () => {
    await shipped
      .getByTestId('roadmap-item')
      .filter({ hasText: itemTitle })
      .getByRole('button', { name: 'Edit' })
      .click()
    // In edit mode the title lives in the card's one Title field.
    await shipped.getByLabel('Title').fill(`${itemTitle} v2`)
    await shipped.getByRole('button', { name: 'Save' }).click()
    const edited = shipped.getByTestId('roadmap-item').filter({ hasText: `${itemTitle} v2` })
    await expect(edited).toBeVisible()
    await edited.scrollIntoViewIfNeeded()
    await admin.screenshot({ path: `${SHOTS}/4-shipped-edited.png`, fullPage: true })
  })

  await test.step('it is a task of the Roadmap project in Memory', async () => {
    const rows = await sql()`
      select t.category, t.lifecycle_status, t.task_kind, ce.system_key
      from thought t
      join thought_entity te on te.thought_id = t.id
      join canonical_entity ce on ce.id = te.entity_id
      where t.normalized_text = ${`${itemTitle} v2`}`
    expect(rows).toEqual([
      { category: 'task', lifecycle_status: 'completed', task_kind: 'fix', system_key: 'roadmap' },
    ])
  })

  await test.step('a member reads the same board, without edit controls', async () => {
    const member = await signIn(browser, 'member')
    await member.goto('/m/memory/projects?view=list')
    await expect(roadmapRow(member)).toHaveCount(1)
    await waitForHydration(member)
    await roadmapRow(member).getByRole('button', { expanded: false }).first().click()
    await expect(roadmapRow(member).getByRole('button', { expanded: true })).toHaveCount(1)
    await roadmapRow(member).getByRole('link', { name: /^Open/ }).click()
    await expect(member).toHaveURL(/\/m\/memory\/projects\/roadmap$/)
    await expect(member.getByTestId('roadmap-shipped').getByText(`${itemTitle} v2`)).toBeVisible()
    await expect(member.getByTestId('roadmap-read-only')).toBeVisible()
    await expect(member.getByTestId('roadmap-add-open')).toHaveCount(0)
    await expect(member.getByRole('button', { name: 'Edit' })).toHaveCount(0)
    await member.screenshot({ path: `${SHOTS}/5-member-read-only.png`, fullPage: true })
    await member.context().close()
  })

  await admin.context().close()
})
