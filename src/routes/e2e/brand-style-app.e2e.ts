import { expect, test } from './e2e-test'
import postgres from 'postgres'
import { registerUser } from './test-helpers'

/**
 * The app never wears the company's brand style (owner 2026-12-22): with a loud active style in the
 * database, the shell, its type and the app icon look exactly as without one. The active set is
 * instance-global: the previous one is parked and restored.
 */
const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!DATABASE_URL, 'DATABASE_URL not set — the spec seeds brand_visual_sets in the test DB')

const NAME = 'e2e loud style'
let _sql: postgres.Sql | null = null
const sql = (): postgres.Sql => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))
let parked: string[] = []

test.beforeAll(async () => {
  const rows = await sql()<{ id: string }[]>`update brand_visual_sets set status = 'retired' where status = 'active' returning id`
  parked = rows.map((r) => r.id)
})
test.afterAll(async () => {
  await sql()`delete from brand_visual_sets where name = ${NAME}`
  for (const id of parked) await sql()`update brand_visual_sets set status = 'active' where id = ${id}`
  await _sql?.end()
})

test('an active brand style changes nothing in the app', async ({ page, context }) => {
  await registerUser(context, page)
  const look = async () => {
    await page.goto('/')
    await expect(page.getByTestId('app-shell')).toBeVisible()
    return page.evaluate(() => {
      const root = getComputedStyle(document.documentElement)
      return {
        tokens: ['--background', '--primary', '--radius', '--font-sans'].map((t) => root.getPropertyValue(t)),
        frame: getComputedStyle(document.querySelector('[data-testid="app-shell"]')!).backgroundColor,
        font: getComputedStyle(document.body).fontFamily,
        icon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
      }
    })
  }
  const before = await look()
  const vars = { '--background': '#ff00aa', '--primary': '#00ff00', '--radius': '3rem', '--font-sans': '"Comic Neue"' }
  await sql()`insert into brand_visual_sets (name, status, css_vars, dark_css_vars) values (${NAME}, 'active', ${sql().json(vars)}, ${sql().json(vars)})`
  expect(await look()).toEqual(before)
})
