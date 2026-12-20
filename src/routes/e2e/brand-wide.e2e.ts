import { expect, test, type BrowserContext, type Page } from './e2e-test'
import postgres from 'postgres'
import { registerUser } from './test-helpers'
import {
  expectBrandFontLoaded,
  expectSelfHostedFamilies,
  recordGoogleFontRequests,
} from './brand-fonts'

/**
 * Cohesion C3 (brand-wide): the style the owner chooses in /brand re-skins the
 * WHOLE app, not only /brand/system. Without an active set the shell wears the
 * app's own look (screenshots + computed baseline); choosing Editorial plum
 * turns the sidebar, nav highlight, company badge, headings and body type
 * plum/serif; choosing Swiss red flips it again (red, square, Inter). Brand is
 * a system module: the nav never shows it "Off" and /brand never shows an
 * activation step.
 *
 * Instance-global state: active sets are parked and restored, the owner role is
 * returned, picker-made sets are removed.
 */

const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!DATABASE_URL, 'DATABASE_URL not set — the walk promotes its user in the test DB')

const SHOTS = 'test-results/brand-wide'
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`

let _sql: postgres.Sql | null = null
const sql = (): postgres.Sql => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))

let previousActive: string[] = []
let previousOwnerId: string | null = null
let email = ''

test.beforeAll(async () => {
  const rows = await sql()<{ id: string }[]>`
    UPDATE brand_visual_sets SET status = 'retired' WHERE status = 'active' RETURNING id`
  previousActive = rows.map((r) => r.id)
  const owners = await sql()`select id from "user" where role = 'owner'`
  previousOwnerId = (owners[0]?.id as string | undefined) ?? null
})

test.afterAll(async () => {
  await sql()`delete from brand_visual_sets where picker_node_id is not null`
  for (const id of previousActive) {
    await sql()`UPDATE brand_visual_sets SET status = 'active' WHERE id = ${id}`
  }
  if (email) await sql()`update "user" set role = 'member' where email = ${email}`
  if (previousOwnerId) await sql()`update "user" set role = 'owner' where id = ${previousOwnerId}`
  await _sql?.end()
})

async function newOwner(context: BrowserContext, page: Page): Promise<void> {
  ;({ email } = await registerUser(context, page))
  await sql()`update "user" set role = 'admin' where role = 'owner'`
  const promoted = await sql()`update "user" set role = 'owner' where email = ${email} returning id`
  expect(promoted).toHaveLength(1)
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

type ShellLook = {
  sidebarBg: string
  frameBg: string
  frameImage: string
  highlightBg: string
  badgeBg: string
  badgeImage: string
  badgeRadius: string
  bodyFont: string
}

async function shellLook(page: Page): Promise<ShellLook> {
  return page.evaluate(() => {
    const cs = (sel: string) => {
      const el = document.querySelector(sel)
      if (!el) throw new Error(`missing ${sel}`)
      return getComputedStyle(el)
    }
    return {
      sidebarBg: cs('[data-testid="shell-sidebar"]').backgroundColor,
      frameBg: cs('[data-testid="app-shell"]').backgroundColor,
      frameImage: cs('[data-testid="app-shell"]').backgroundImage,
      highlightBg: cs('[data-testid="shell-sidebar"] [aria-current="page"]').backgroundColor,
      badgeBg: cs('[data-testid="shell-company-badge"]').backgroundColor,
      badgeImage: cs('[data-testid="shell-company-badge"]').backgroundImage,
      badgeRadius: cs('[data-testid="shell-company-badge"]').borderRadius,
      bodyFont: getComputedStyle(document.body).fontFamily,
    }
  })
}

const headingFont = (page: Page) =>
  page
    .locator('h1')
    .first()
    .evaluate((el) => getComputedStyle(el).fontFamily)

/** Dashboard, Settings — returns the dashboard look and the Settings heading font. */
async function tour(page: Page, tag: string): Promise<{ look: ShellLook; heading: string }> {
  await page.goto('/')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Welcome back/, level: 1 })).toBeVisible()
  const look = await shellLook(page)
  await page.screenshot({ path: `${SHOTS}/${tag}-dashboard.png` })
  await page.goto('/settings')
  await expect(page.locator('h1').first()).toBeVisible()
  const heading = await headingFont(page)
  await page.screenshot({ path: `${SHOTS}/${tag}-settings.png` })
  return { look, heading }
}

async function choose(page: Page, nodeId: string): Promise<void> {
  await page.goto(`/brand?style=${nodeId}`)
  // Hydration is the readiness signal; 'networkidle' never comes while the
  // shell's call feed (SSE, /api/calls/stream) is open.
  await expect(page.locator('body')).toHaveAttribute('data-eigen-hydrated', 'true')
  await page.getByRole('button', { name: 'Choose this style' }).click()
  await expect(page.getByTestId('chosen-notice')).toBeVisible()
}

test('the chosen style re-skins the whole shell, and a second choice changes it again', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000)
  const googleFontRequests = recordGoogleFontRequests(context)
  await page.setViewportSize({ width: 1280, height: 800 })
  await newOwner(context, page)

  // Brand is a system module and a Company section (8a2ddc1d; no sidebar entry: wish 95027aca);
  // /brand opens on the guideline's home (the workbook framework), the picker is its Style tab.
  await page.goto('/settings/org')
  await expect(page.getByTestId('shell-nav-brand')).toHaveCount(0)
  await expect(page.getByTestId('company-nav-brand')).toHaveAttribute('href', '/brand')
  await page.goto('/brand')
  await expect(page.getByTestId('guide-home-page')).toBeVisible()
  await page.getByTestId('brand-tab-style').click()
  await expect(page.getByRole('heading', { name: 'Pick a direction' })).toBeVisible()
  await expect(page.getByText('The branding module is inactive')).toHaveCount(0)

  // ---- no active set: the app's own look. Light (the test browser's preference): the light
  //      frame (#fafafa) the sidebar sits on (wish b8ee8878: a real light mode) ----
  const before = await tour(page, '0-default')
  expect(before.look.frameBg).toBe('rgb(250, 250, 250)')
  expect(before.look.sidebarBg).toBe('rgba(0, 0, 0, 0)')
  expect(before.look.bodyFont).toMatch(/^Inter,/)
  // Dark: the ocean-slate frame (#17212b, owner 2026-12-19; was #101010, wish fe01a730) with the soft blue glow top right; the coral-rimmed badge.
  await page.emulateMedia({ colorScheme: 'dark' })
  const night = await tour(page, '0-default-dark')
  expect(night.look.frameBg).toBe('rgb(23, 33, 43)')
  expect(night.look.frameImage).toMatch(/^radial-gradient\(.*radial-gradient\(/)
  expect(night.look.sidebarBg).toBe('rgba(0, 0, 0, 0)')
  expect(night.look.badgeImage).toMatch(/^radial-gradient\(/)
  await page.emulateMedia({ colorScheme: 'light' })
  expect(before.heading).toMatch(/^Inter,/)
  // No active set: no brand @font-face at all.
  await expect(page.locator('style[data-brand-fonts]')).toHaveCount(0)

  // ---- Editorial plum: plum chrome, Playfair headings, Source Serif body ----
  await choose(page, 'editorial-classic-plum')
  const plum = await tour(page, '1-plum')
  expect(plum.look.badgeBg).toBe('rgb(91, 42, 110)') // #5b2a6e
  expect(plum.look.sidebarBg).not.toBe(before.look.sidebarBg)
  expect(plum.look.highlightBg).not.toBe(before.look.highlightBg)
  expect(plum.look.badgeRadius).toBe('1.6px') // --radius 0.125rem × 0.8 (rounded-md)
  expect(plum.look.bodyFont).toMatch(/^"Source Serif 4"/)
  expect(plum.heading).toMatch(/^"Playfair Display"/)
  // The set's three families, self-hosted by the box (downloaded server-side, served from
  // /fonts/brand/…), and the web font actually arrives in the browser from there.
  await expectSelfHostedFamilies(page, ['Playfair Display', 'Source Serif 4', 'IBM Plex Mono'])
  await expectBrandFontLoaded(page, 'Playfair Display')

  await page.setViewportSize({ width: 1280, height: 2400 })
  await page.goto('/brand/system')
  const primary = page
    .locator('[data-testid="system-scope"] button[data-variant="default"]')
    .first()
  await expect(primary).toBeVisible()
  expect(await primary.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    'rgb(91, 42, 110)',
  )
  await page.screenshot({ path: `${SHOTS}/1-plum-brand-system.png` })
  await page.setViewportSize({ width: 1280, height: 800 })

  // ---- Swiss red: a second choice changes everything again ----
  await choose(page, 'swiss-grid-red')
  const red = await tour(page, '2-red')
  expect(red.look.badgeBg).toBe('rgb(200, 16, 46)') // #c8102e
  expect(red.look.sidebarBg).not.toBe(plum.look.sidebarBg)
  expect(red.look.badgeRadius).toBe('0px')
  expect(red.look.bodyFont).toMatch(/^"?Inter"?,/)
  expect(red.heading).toMatch(/^"?Inter"?,/)
  // The fonts follow: plum's faces are gone, red's own families are self-hosted instead.
  await expectSelfHostedFamilies(page, ['Inter', 'JetBrains Mono'])
  await page.setViewportSize({ width: 1280, height: 2400 })
  await page.goto('/brand/system')
  await page.screenshot({ path: `${SHOTS}/2-red-brand-system.png` })
  // The browser never contacted Google Fonts (owner, 2026-12-09).
  expect(googleFontRequests).toEqual([])
})
