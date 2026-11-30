import type { Page } from '@playwright/test'
import { becomeCompanyOwner, type CompanyOwnerSwap } from './company-owner'
import { expect, test } from './e2e-test'
import { gotoHydrated, registerUser } from './test-helpers'

/**
 * Step 3 of plan/phase-module-releases.md (the pilot): Contacts is an official module the core loads
 * from its bundle (modules-dist/contacts/<version>/, built by scripts/e2e.sh). Same URLs, tools and
 * behaviour as when it was compiled in: Email › People renders on the server and hydrates as an
 * island, adding a contact posts its form action and lands on the contact, the list shows it, the
 * /api/contacts endpoints answer, and the contacts.* tools run through the registry, gated as before.
 */

type ToolResult = { ok: true; value: unknown } | { ok: false; text: string }

async function callTool(
  page: Page,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const res = await page.request.post('/api/mcp', {
    headers: { accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  const body = (await res.json()) as {
    result?: { isError?: boolean; content?: Array<{ text: string }> }
    error?: { message: string }
  }
  if (body.error) return { ok: false, text: body.error.message }
  const text = body.result?.content?.[0]?.text ?? ''
  if (body.result?.isError) return { ok: false, text }
  return { ok: true, value: JSON.parse(text) }
}

async function tool(
  page: Page,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const r = await callTool(page, name, args)
  if (!r.ok) throw new Error(`${name} failed: ${r.text}`)
  return r.value
}

/** The island client entries the page imported (the dynamic import of IslandHost). */
const islandScripts = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((e) => new URL(e.name).pathname)
      .filter((p) => p.startsWith('/_modules/')),
  )

test.describe('Official modules: Contacts from its bundle', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  test('Email › People pages, form action, endpoints and tools, all from the loaded module', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const page = await context.newPage()
    const { email } = await registerUser(context, page)
    const owner: CompanyOwnerSwap = await becomeCompanyOwner(email)
    try {
      await test.step('the loader loaded contacts from its bundle', async () => {
        const status = (await tool(page, 'kernel.module_release_status')) as {
          modules: { id: string; loaded: { version: string } | null; distribution: string | null }[]
        }
        const contacts = status.modules.find((m) => m.id === 'contacts')
        expect(contacts, JSON.stringify(status)).toBeTruthy()
        expect(contacts!.loaded?.version).toBe(contacts!.distribution)
      })

      await test.step('/m/email/people renders on the server as the contacts island', async () => {
        const res = await page.request.get('/m/email/people')
        expect(res.status()).toBe(200)
        expect(await res.text()).toContain('data-island="contacts')
      })

      const name = `Ada Pilot ${Date.now()}`
      await test.step('adding a contact posts the form action and opens the contact', async () => {
        await gotoHydrated(page, '/m/email/people/new')
        await expect
          .poll(async () =>
            (await islandScripts(page)).some((p) => p.startsWith('/_modules/contacts/')),
          )
          .toBe(true)
        await page.getByTestId('contact-form').locator('input[name="name"]').fill(name)
        await page.getByTestId('contact-submit').click()
        await expect(page).toHaveURL(/\/m\/email\/people\/[0-9a-f-]{36}$/)
        await expect(page.getByText(name).first()).toBeVisible()
      })

      await test.step('the list shows it', async () => {
        await gotoHydrated(page, '/m/email/people')
        await expect(page.getByTestId('contact-row').filter({ hasText: name })).toHaveCount(1)
      })

      await test.step('the /api/contacts endpoints answer from the module', async () => {
        const bad = await page.request.post('/api/contacts/sharing', {
          data: { action: 'nope', ids: [] },
        })
        expect(bad.status()).toBe(400)
        expect(((await bad.json()) as { code?: string }).code).toBe('invalid')
      })

      await test.step('contacts.list runs through the registry and sees it', async () => {
        const listed = (await tool(page, 'contacts.list', {})) as
          { contacts?: Array<{ name: string }> } | Array<{ name: string }>
        const rows = Array.isArray(listed) ? listed : (listed.contacts ?? [])
        expect(rows.map((c) => c.name)).toContain(name)
      })
    } finally {
      await owner.restore()
      await context.close()
    }
  })
})
