import { expect, test, type BrowserContext, type Page } from './e2e-test'
import postgres from 'postgres'
import { registerUser } from './test-helpers'

/**
 * C3b proof: one page frame. Every area page opens with the same PageHeader
 * (h1, description, optional status pill and actions, tabs below) on the
 * same left edge — the one title slot: the pane's first 80px row, 24px in — and uses the full width of the pane (polish P-3); the
 * signed-out pages share the shell's tokens and the one
 * wordmark. Screenshots go to PAGE_FRAME_SHOTS (default
 * test-results/page-frame) and are meant to be looked at side by side.
 */

const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!DATABASE_URL, 'DATABASE_URL not set — the walk promotes its user in the dev DB')

const SHOTS = process.env.PAGE_FRAME_SHOTS ?? 'test-results/page-frame'
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`

let _sql: postgres.Sql | null = null
const sql = () => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))
test.afterAll(async () => {
  await _sql?.end()
})

async function newAdmin(context: BrowserContext, page: Page): Promise<void> {
  const { email } = await registerUser(context, page, { emailDomain: 'test.eigen' })
  const updated = await sql()`
    update "user" set role = 'admin', onboarding_completed = true where email = ${email} returning id`
  if (updated.length !== 1) throw new Error(`could not promote ${email} to admin`)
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

const header = (page: Page) => page.getByTestId('page-header')
/** The title row's left edge: the part's mark when the header carries one
 *  (6e5a39a7: area headers show their module's mark before the title; the
 *  dashboard has none), else the h1. */
const h1Left = async (page: Page) => {
  const mark = header(page).getByTestId('page-mark')
  const first = (await mark.count()) > 0 ? mark : header(page).locator('h1')
  return (await first.boundingBox())!.x
}

test('every area page wears the one page header', async ({ page, context }) => {
  // About 35 page loads: 1 min alone, over 3 in a full run on both workers.
  test.setTimeout(360_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await newAdmin(context, page)

  // [path, h1, tabs testid or null]
  // Messages is a full-bleed app layout (Slack-style, P-5 stream): its own h1, no page header.
  await page.goto('/messages')
  await expect(page.getByRole('heading', { level: 1, name: 'Messages' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)

  const areas: Array<[string, string | RegExp, string | null]> = [
    // The greeting comes with the page once its line is written (d9ff6153); until then the title is "Welcome back".
    ['/', /^(Welcome back|Good (morning|afternoon|evening))/, null],
    ['/m/website', 'Website', 'website-nav'],
    ['/m/email', 'Email', null],
    // Brand is a sidebar entry of its own (2f3e5c60): its title, its own tabs below it.
    ['/brand', 'Brand', 'brand-nav'],
    ['/assistant', 'Your company brain', 'assistant-area-nav'],
    ['/m/memory', 'Projects', 'memory-nav'],
  ]
  const lefts: Record<string, number> = {}
  for (const [path, title, nav] of areas) {
    await page.goto(path)
    await expect(header(page).getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    // The dashboard keeps its one-line subline; no area has a "?" by its title (owner 2026-12-22).
    if (path === '/') await expect(header(page).getByTestId('page-description')).toBeVisible()
    else await expect(header(page).getByTestId('page-info')).toHaveCount(0)
    if (nav) {
      // Tabs sit BELOW the title, exactly one current.
      const tabs = page.getByTestId(nav)
      await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1)
      const titleBox = (await header(page).locator('h1').boundingBox())!
      const navBox = (await tabs.boundingBox())!
      expect(navBox.y).toBeGreaterThan(titleBox.y + titleBox.height)
    }
    lefts[path] = await h1Left(page)
    await page.screenshot({ path: `${SHOTS}/area${path === '/' ? '-dashboard' : path.replaceAll('/', '-')}.png` })
  }
  // The one title slot (owner, 2026-12-20): the mark (or the dashboard's h1) 24px in from the pane's
  // left edge, centred in the pane's first 80px row (the mark 24px from the top too). (The official modules' pages — Website, Brand,
  // Calls … — carry the frame they were built with: they follow once rebuilt on this core.)
  for (const path of ['/', '/m/email', '/assistant', '/m/memory']) {
    await page.goto(path)
    const pane = (await page.getByTestId('shell-content').boundingBox())!
    const mark = header(page).getByTestId('page-mark')
    const first = (await mark.count()) > 0 ? mark : header(page).locator('h1')
    const box = (await first.boundingBox())!
    expect(Math.abs(box.x - pane.x - 24), `${path} x`).toBeLessThan(2)
    expect(Math.abs(box.y + box.height / 2 - pane.y - 40), `${path} y`).toBeLessThan(2)
  }

  // One left edge for every framed page.
  const edge = lefts['/']
  for (const path of ['/m/website', '/m/email', '/brand', '/assistant', '/m/memory'])
    expect(Math.abs(lefts[path] - edge), path).toBeLessThan(2)

  // Settings is the exception (owner, 2026-12-20): a breadcrumb, its own sidebar beside the
  // section (the main nav stays), each section's title as the page's one h1, the section in one
  // wide centred column.
  await page.goto('/settings')
  await expect(page.getByTestId('settings-sidebar').getByTestId('settings-nav').locator('[aria-current="page"]')).toHaveCount(1)
  await expect(page.getByTestId('settings-breadcrumb')).toContainText('Account')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByTestId('settings-header').getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/area-settings.png` })

  // Full width (P-3): the frame fills the content pane — no centred max-w column.
  for (const path of ['/', '/m/email', '/assistant', '/m/memory', '/settings']) {
    await page.goto(path)
    const frame = page.locator('[data-page-frame]').first()
    const pane = (await page.getByTestId('shell-content').boundingBox())!
    const box = (await frame.boundingBox())!
    expect(Math.abs(box.width - pane.width), path).toBeLessThan(2)
  }

  // A page you can open is on: no "Active" badge at its title, in the core or a module (owner 2026-12-22).
  for (const path of ['/m/website', '/m/email', '/m/memory']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('module-status').filter({ visible: true })).toHaveCount(0)
  }

  // Website: tabs, no breadcrumb, the primary Add uses the primary token.
  await page.goto('/m/website')
  await expect(page.getByRole('navigation', { name: 'breadcrumb' })).toHaveCount(0)
  await expect(page.getByTestId('add-app')).toHaveAttribute('data-slot', 'button')
  await page.getByTestId('website-tab-settings').click()
  await expect(page).toHaveURL(/\/m\/website\/settings$/)
  await expect(page.getByRole('link', { name: 'Back to repositories' })).toHaveCount(0)
  await page.getByTestId('website-tab-site').click()
  await expect(page).toHaveURL(/\/m\/website\/site$/)
  await page.screenshot({ path: `${SHOTS}/website-site.png` })

  // Plain words for the owner.
  await page.goto('/')
  await expect(page.locator('body')).not.toContainText(/kernel|GTD|hybrid retrieval/)
  // Wish 57d4249f: the dashboard is the inbox; no module tiles or switches on it.
  await expect(page.getByTestId('dashboard-section-needs_you')).toBeVisible()
  // Email: personal mail (the inbox) first (/m/email lands there); the company's automatic pending + sent mail under
  // Transactional mail (owner and admins); the developer recipe is the API section under Setup.
  await page.goto('/m/email')
  await expect(page).toHaveURL(/\/m\/email\/inbox$/)
  // Owner 2026-12-23: the mailbox has no tabs; company sending is the Email Studio, one button away.
  await expect(page.getByTestId('email-nav')).toHaveCount(0)
  await page.getByTestId('email-open-studio').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Email Studio' })).toBeVisible()
  await page.getByTestId('email-studio-nav-transactional').click()
  await expect(page.getByTestId('email-pending-header').or(page.getByTestId('email-not-connected'))).toBeVisible()
  await page.goto('/m/email/setup')
  await expect(page.getByTestId('email-studio-nav-api')).toBeVisible()
  await expect(page.getByText('How to send mail')).not.toBeVisible()
  await page.screenshot({ path: `${SHOTS}/email.png`, fullPage: true })
  await page.goto('/settings/llm')
  await expect(page.locator('body')).not.toContainText(
    /entity extraction|capture enrichment|Model Configuration|LLM providers/,
  )
  await page.screenshot({ path: `${SHOTS}/settings-llm.png`, fullPage: true })
  await page.goto('/settings/passkeys')
  await expect(page.getByTestId('session-row').first()).not.toContainText('Unknown')
  await page.screenshot({ path: `${SHOTS}/settings-passkeys.png` })
  await page.goto('/m/memory/tasks')
  await page.screenshot({ path: `${SHOTS}/memory-tasks.png` })

  // A malformed brand-set id is a plain 404, not the validator's text.
  const bad = await page.goto('/brand/editor/x')
  expect(bad?.status()).toBe(404)
  await expect(page.locator('body')).not.toContainText('setId must be a uuid')
})

test('signed-out pages share the shell language and the one wordmark', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  for (const [path, h1] of [
    ['/login', 'Sign in'],
    ['/signup', 'Create an account'],
    ['/claim', 'Claim your company'],
    ['/invite', 'Join your company'],
  ] as const) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible()
    await expect(page.getByTestId('wordmark')).toHaveText('eigenEnterprise')
    await expect(page.locator('body')).not.toContainText('Eigen Enterprise')
    // The shell's tokens (white default or the brand style), never the old sage-grey #e8ede5.
    const bg = await page
      .getByTestId('public-surface')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(bg).not.toBe('rgb(232, 237, 229)')
    await page.screenshot({ path: `${SHOTS}/signed-out${path.replaceAll('/', '-')}.png` })
  }
  // Login and signup both offer the way back home.
  for (const path of ['/login', '/signup']) {
    await page.goto(path)
    await expect(page.getByTestId('back-home')).toBeVisible()
  }
  const missing = await page.goto('/no-such-page')
  expect(missing?.status()).toBe(404)
  await expect(page.getByTestId('wordmark')).toHaveText('eigenEnterprise')
  await page.screenshot({ path: `${SHOTS}/signed-out-404.png` })

  await page.goto('/s')
  await expect(page).not.toHaveTitle(/^Website$/)
  await page.screenshot({ path: `${SHOTS}/signed-out-s.png` })
  const site404 = await page.goto('/s/no-such-page')
  expect(site404?.status()).toBe(404)
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/signed-out-s-404.png` })
})
