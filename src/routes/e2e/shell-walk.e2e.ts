import { expect, test, type BrowserContext, type Page } from './e2e-test'
import postgres from 'postgres'
import { registerUser } from './test-helpers'
import { becomeCompanyOwner, type CompanyOwnerSwap } from './company-owner'

/**
 * Phase-cohesion C2 proof: one shell. As an admin, click every navigation
 * entry and every settings section; each lands inside the shell with exactly
 * one highlighted entry and a "<Page> · <Section> · eigenEnterprise" title.
 * The company badge is the way to the dashboard at /; the assistant is the
 * top bar on every page, not a nav entry (polish P-1/P-2).
 * Removed URLs 404 inside the shell with the way back to the dashboard.
 * Screenshots go to SHELL_WALK_SHOTS (default test-results/shell-walk).
 */

const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!DATABASE_URL, 'DATABASE_URL not set — the walk promotes its user in the dev DB')

const SHOTS = process.env.SHELL_WALK_SHOTS ?? 'test-results/shell-walk'
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`

let _sql: postgres.Sql | null = null
const sql = () => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))
// The Ask bar routes through Clef on the company's provider — the owner's (company-owner.ts).
// The walk's admin becomes the owner so Clef answers from the mock gateway, not from the real
// key of whatever owner the shared test DB has (real Clef found "Hello" unsure: 0.46).
let owner: CompanyOwnerSwap | null = null
test.afterEach(async () => {
  await owner?.restore()
  owner = null
})
test.afterAll(async () => {
  await _sql?.end()
})

async function newAdmin(context: BrowserContext, page: Page): Promise<void> {
  const { email } = await registerUser(context, page, { emailDomain: 'test.eigen' })
  const updated = await sql()`update "user" set role = 'admin' where email = ${email} returning id`
  if (updated.length !== 1) throw new Error(`could not promote ${email} to admin`)
  owner = await becomeCompanyOwner(email)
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

const sidebar = (page: Page) => page.getByTestId('shell-sidebar')

/**
 * `current` = the one highlighted sidebar entry (a nav id or 'company-link'), or null for none.
 * 'settings': the main nav stays and highlights Settings; the settings page carries its own
 * sidebar beside the section (owner, 2026-12-20).
 */
async function expectInShell(page: Page, current: string | null, title: RegExp): Promise<void> {
  await expect(page.getByTestId('app-shell')).toBeVisible()
  // The assistant's top bar is on every signed-in page.
  await expect(page.getByTestId('assistant-bar-input')).toBeVisible()
  await expect(sidebar(page).locator('[aria-current="page"]')).toHaveCount(current ? 1 : 0)
  if (current === 'settings') {
    await expect(sidebar(page).getByTestId('shell-nav-settings')).toHaveAttribute('aria-current', 'page')
    await expect(page.getByTestId('settings-frame').getByTestId('settings-sidebar')).toBeVisible()
  } else if (current) {
    const testid = current === 'company-link' ? 'shell-company-link' : `shell-nav-${current}`
    await expect(sidebar(page).getByTestId(testid)).toHaveAttribute('aria-current', 'page')
  }
  await expect(page).toHaveTitle(title)
}

test('every navigation entry and settings section renders inside the one shell', async ({
  page,
  context,
}) => {
  // ~60 pages, each loading the dashboard feeds: 3.4–3.8 min in a green gate (v0.6.15/16), 4.2–4.5 min
  // under load — 4 min was the walk's own length, not a hang (traces: no stalled page, slow
  // /api/memory/company-projects on the shard database).
  test.setTimeout(360_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await newAdmin(context, page)

  // No Assistant, Overview or Agent entry any more (P-1, P-2).
  // One page load proves all three (the loop reloaded the same page per entry).
  await page.goto('/')
  for (const gone of ['chat', 'overview', 'agent']) {
    await expect(sidebar(page).getByTestId(`shell-nav-${gone}`)).toHaveCount(0)
  }

  const entries: Array<[string, RegExp, RegExp]> = [
    ['messages', /\/messages$/, /^Messages · eigenEnterprise$/],
    ['website', /\/m\/website$/, / · Website · eigenEnterprise$/],
    // Email opens your inbox (58201e6c); Memory lands on What the brain knows (wish f3fc516e).
    ['email', /\/m\/email\/inbox$/, /^Inbox · Email · eigenEnterprise$/],
    // Brand left the sidebar (95027aca: Settings links it); Memory is Projects and lands on the
    // Projects page (Projects GTD S2: the Tasks tab is gone, its todos are a section of Projects).
    ['memory', /\/m\/memory\/projects$/, /^Projects · Projects · eigenEnterprise$/],
    ['settings', /\/settings$/, /^Account · Settings · eigenEnterprise$/],
  ]
  await page.goto('/')
  for (const [id, url, title] of entries) {
    await sidebar(page).getByTestId(`shell-nav-${id}`).click()
    await expect(page).toHaveURL(url)
    await expectInShell(page, id, title)
    await page.screenshot({ path: `${SHOTS}/nav-${id}.png` })
  }
  // The company badge opens the dashboard.
  await sidebar(page).getByTestId('shell-company-link').click()
  await expect(page).toHaveURL(/\/$/)
  await expectInShell(page, 'company-link', /^Dashboard · eigenEnterprise$/)
  await expect(page.getByTestId('dashboard')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/nav-dashboard.png` })

  // The one assistant: ⌘K / Ctrl+K from any page, the panel docks right of the
  // page and stays open with its conversation across client-side navigation.
  await page.goto('/m/website')
  await page.waitForFunction(() => document.body.dataset.eigenHydrated === 'true')
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByTestId('assistant-bar-input')).toBeFocused()
  await page.keyboard.type('What can you do?')
  await page.keyboard.press('Enter')
  const panel = page.getByTestId('assistant-panel')
  await expect(panel).toBeVisible()
  await expect(panel.getByText('What can you do?')).toBeVisible()
  // The panel slides in (panelSlide): measure once its open transition has ended.
  await page.waitForFunction(() => document.querySelector('[data-testid="assistant-panel"]')?.getAnimations({ subtree: true }).length === 0)
  const panelBox = (await panel.boundingBox())!
  const contentBox = (await page.getByTestId('shell-content').boundingBox())!
  expect(panelBox.x).toBeGreaterThanOrEqual(contentBox.x + contentBox.width - 1)
  expect(panelBox.width).toBeGreaterThanOrEqual(320)
  await page.screenshot({ path: `${SHOTS}/assistant-panel.png` })
  await sidebar(page).getByTestId('shell-nav-memory').click()
  await expect(page).toHaveURL(/\/m\/memory\/projects$/)
  await expect(panel.getByText('What can you do?')).toBeVisible()
  await page.getByTestId('assistant-close').click()
  await expect(panel).toHaveCount(0)

  // Members & invites is a Company tab now, reached from the sidebar's Company entry
  // (Contribute 0e10c045): same address, its own header and tabs inside the one shell.
  await page.goto('/settings')
  await expect(page.getByTestId('settings-nav-members')).toHaveCount(0)
  await page.goto('/')
  await sidebar(page).getByTestId('shell-nav-company').click()
  await expect(page.getByTestId('company-frame')).toBeVisible()
  await page.getByTestId('company-nav-members').click()
  await expect(page).toHaveURL(/\/settings\/members$/)
  await expectInShell(page, 'company', /^Members & invites · Company · eigenEnterprise$/)
  await expect(page.getByTestId('company-nav-members')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 1, name: 'Company' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Members & invites' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/company-members.png`, fullPage: true })

  // AI Co-workers is a Company tab, not a sidebar entry (Contribute d432ec2c): same address.
  await expect(sidebar(page).getByTestId('shell-nav-coworkers')).toHaveCount(0)
  await expect(page.getByTestId('company-nav-coworkers')).toHaveText('AI Co-workers')
  await page.getByTestId('company-nav-coworkers').click()
  await expect(page).toHaveURL(/\/coworkers$/)
  await expectInShell(page, 'company', /AI Co-workers/)
  await expect(page.getByTestId('company-nav-coworkers')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 1, name: 'Company' })).toBeVisible()

  const sections: Array<[string, RegExp, string]> = [
    ['llm',/\/settings\/llm$/, 'AI provider'],
    ['ai-usage', /\/settings\/ai-usage$/, 'AI usage'],
    ['passkeys', /\/settings\/passkeys$/, 'Passkeys & sessions'],
    ['api-keys', /\/settings\/api-keys$/, 'API keys'],
    ['account', /\/settings$/, 'Account'],
  ]
  await page.goto('/settings')
  for (const [id, url, name] of sections) {
    await page.getByTestId(`settings-nav-${id}`).click()
    await expect(page).toHaveURL(url)
    await expectInShell(page, 'settings', new RegExp(`^${name} · Settings · eigenEnterprise$`))
    await expect(page.getByTestId(`settings-nav-${id}`)).toHaveAttribute('aria-current', 'page')
    // Each section page's own title is its h1, under the Settings breadcrumb.
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
    await expect(page.getByTestId('settings-breadcrumb')).toContainText(name)
    await page.screenshot({ path: `${SHOTS}/settings-${id}.png`, fullPage: true })
  }
  // Passkeys never hang on "Loading…"; the current session is listed.
  await page.goto('/settings/passkeys')
  await expect(page.getByText('Loading…')).toHaveCount(0)
  await expect(page.getByTestId('passkeys-empty')).toBeVisible()
  // A readable device (or when it signed in) — never "Unknown device · Unknown address".
  await expect(page.getByTestId('session-row').first()).not.toContainText('Unknown')
  await expect(page.getByText('this browser')).toBeVisible()
  // No password form anywhere in settings.
  await page.goto('/settings')
  await expect(page.getByText(/password/i).filter({ hasText: 'Change password' })).toHaveCount(0)

  // Kept pages that wait for C3 still render in the shell.
  // The assistant's linkable pages belong to no nav entry: the top bar is their way in.
  const kept: Array<[string, string | null]> = [
    ['/m/memory/projects', 'memory'],
    ['/m/memory/tasks', 'memory'],
    // The company brain is a Company tab (wish b3200002): its pages mark Company, not Projects.
    ['/m/memory/capture', 'company'],
    ['/assistant', null],
    ['/assistant/activity', null],
    ['/m/website/settings', 'website'],
  ]
  // waitUntil 'commit': the assertions wait for the rendered shell itself; the default 'load'
  // also waited for every dev-mode module request of each page before the first check.
  for (const [path, current] of kept) {
    await page.goto(path, { waitUntil: 'commit' })
    await expectInShell(page, current, / · eigenEnterprise$/)
    await page.screenshot({ path: `${SHOTS}/kept${path.replaceAll('/', '-')}.png` })
  }

  // Moved URLs redirect (src/lib/server/route-redirects.ts) and land inside the shell: /m/memory is
  // Projects. (/m/memory/tasks is a page again since 2026-12-20: the Tasks tab.)
  const redirects: Array<[string, number, RegExp]> = [['/m/memory', 307, /\/m\/memory\/projects$/]]
  for (const [path, status, to] of redirects) {
    const res = await page.goto(path, { waitUntil: 'commit' })
    const first = await res?.request().redirectedFrom()?.response()
    expect(first?.status(), path).toBe(status)
    await expect(page).toHaveURL(to)
    await expectInShell(page, 'memory', /^Projects · Projects · eigenEnterprise$/)
  }

  // Removed URLs 404 inside the shell, with the way back to the dashboard.
  for (const path of [
    '/overview',
    '/agent',
    '/agent/runs',
    '/agent/runs/1',
    '/agent/activity',
    '/agent/roadmap',
    '/graph',
    '/memory',
    '/memory/tasks',
    '/memory/notes',
    '/capture',
    '/chat',
    '/eval',
    '/feedback',
    '/admin/queue',
    '/demo',
    '/register',
    '/api-keys',
    '/settings/agents',
    '/settings/scheduled-tasks',
    '/settings/hosting',
    '/runs',
    '/activity',
    '/settings/extensions',
    '/m/brand',
    '/m/website/hosting',
    '/m/memory/projects/not-a-project',
  ]) {
    const res = await page.goto(path, { waitUntil: 'commit' })
    expect(res?.status(), path).toBe(404)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('error-back')).toHaveText('Back to the dashboard')
  }
  await page.screenshot({ path: `${SHOTS}/removed-404.png` })

  // Phone: the drawer carries the same nav.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings/api-keys')
  // A tap before hydration opens nothing.
  await page.waitForFunction(() => document.body.dataset.eigenHydrated === 'true')
  // The top bar's sides are the pane's own edges (owner 2026-12-23).
  const pane = (await page.getByTestId('shell-panel').boundingBox())!
  expect((await page.getByTestId('shell-menu-toggle').boundingBox())!.x).toBe(pane.x)
  // The settings sidebar folds into a drop-down that names the open section and closes on a pick.
  await expect(page.getByTestId('settings-frame').getByTestId('settings-sidebar')).toBeHidden()
  const settingsMenu = page.getByTestId('settings-menu')
  await expect(settingsMenu).toHaveText('API keys')
  await settingsMenu.click()
  await page.getByTestId('settings-menu-content').getByTestId('settings-nav-passkeys').click()
  await expect(page).toHaveURL(/\/settings\/passkeys$/)
  await expect(page.getByTestId('settings-menu-content')).toHaveCount(0)
  await expect(settingsMenu).toHaveText('Passkeys & sessions')
  await page.getByTestId('shell-menu-toggle').click()
  await expect(page.getByTestId('shell-drawer').getByTestId('shell-company-link')).toBeVisible()
  await expect(page.getByTestId('shell-drawer').getByTestId('shell-nav-memory')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/phone-drawer.png` })
  await page.getByTestId('shell-drawer').getByTestId('shell-nav-memory').click()
  await expect(page).toHaveURL(/\/m\/memory\/projects$/)
  await page.screenshot({ path: `${SHOTS}/phone-memory.png` })
  // Phone (owner 2026-12-23): no Chat button; a tap on the brain field opens the full-screen
  // chat with its field ready.
  await expect(page.getByTestId('assistant-toggle')).toBeHidden()
  await page.getByTestId('assistant-bar-input').click()
  const sheet = page.getByTestId('assistant-panel')
  await expect(sheet).toBeVisible()
  // It slides in from the right: measure it where it comes to rest.
  await expect.poll(async () => (await sheet.boundingBox())!.x).toBe(0)
  const box = (await sheet.boundingBox())!
  // With today's AI use loaded, the header still fits: the close button is whole at every phone width.
  await expect(page.getByTestId('assistant-usage')).toBeAttached()
  for (const width of [360, 384, 390, 412, 430]) {
    await page.setViewportSize({ width, height: 844 })
    await expect
      .poll(async () => {
        const close = (await page.getByTestId('assistant-close').boundingBox())!
        return close.x + close.width <= width
      }, { message: `the close button is cut off at ${width}px` })
      .toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  expect(box.width).toBeGreaterThanOrEqual(389)
  await expect(page.getByTestId('assistant-composer-input')).toBeFocused()
  await page.screenshot({ path: `${SHOTS}/phone-assistant.png` })
  await page.getByTestId('assistant-close').click()
  await expect(sheet).toHaveCount(0)
})

test('signed out: unknown pages and dead ends offer Sign in', async ({ page }) => {
  const res = await page.goto('/graph')
  expect(res?.status()).toBe(404)
  await expect(page.getByTestId('error-back')).toHaveText('Sign in')
  await expect(page.getByTestId('app-shell')).toHaveCount(0)
  // The public company site is for visitors: its 404 never offers "Sign in".
  const site404 = await page.goto('/s/no-such-page')
  expect(site404?.status()).toBe(404)
  await expect(page.getByTestId('site-error')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0)
  await page.goto('/invite?token=nope')
  await expect(page.getByTestId('invite-sign-in')).toHaveAttribute('href', '/login')
  await page.screenshot({ path: `${SHOTS}/signed-out-invite.png` })
})
