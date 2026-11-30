import type { Page } from '@playwright/test'
import { becomeCompanyOwner, type CompanyOwnerSwap } from './company-owner'
import { expect, test } from './e2e-test'
import { gotoHydrated, registerUser } from './test-helpers'

/**
 * Step 2 of plan/phase-module-releases.md §9, in the running app: the hello fixture bundle
 * (built by scripts/e2e-hello-module.sh into modules-dist/: 0.1.0 named by DISTRIBUTION.json,
 * 0.2.0 with a "module v2" heading) is loaded at boot; its page renders on the server and
 * hydrates, its form action, endpoint and tool work, and 0.2.0 is installed and rolled back
 * through the kernel tools while the same dev server keeps running. §11: its `hello.greet` tool
 * reaches the `hello.greeter` port at call time, and its `hello.card` embed sits on a core page
 * (the dev-only /e2e-harness/embed), rendered on the server, hydrated, with a working action that
 * refreshes the host page; after the install of 0.2.0 the same page shows the v2 card.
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

const awaitsApproval = (r: ToolResult): boolean =>
  !r.ok && /requires approval|awaiting approval/.test(r.text)

/** An approvalAlways tool: the call waits, the signed-in owner approves its card, the call runs. */
async function toolWithApproval(
  page: Page,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const first = await callTool(page, name, args)
  expect(awaitsApproval(first), `${name} should wait for approval: ${JSON.stringify(first)}`).toBe(
    true,
  )
  await approvePending(page, name)
  return tool(page, name, args)
}

/** A mutate tool: the company's approval mode decides whether it waits; if it does, approve it. */
async function toolApprovedIfAsked(
  page: Page,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const first = await callTool(page, name, args)
  if (first.ok) return first.value
  if (!awaitsApproval(first)) throw new Error(`${name} failed: ${first.text}`)
  await approvePending(page, name)
  return tool(page, name, args)
}

/** Approves, as the signed-in owner, the pending approval request of `name` (the approval card's POST). */
async function approvePending(page: Page, name: string): Promise<void> {
  const pending = (await tool(page, 'kernel.approvals_list', { status: 'pending' })) as Array<{
    id: string
    toolName: string
  }>
  const request = pending.find((r) => r.toolName === name)
  expect(request, `a pending approval for ${name}`).toBeTruthy()
  const decided = await page.request.post(`/api/approvals/${request!.id}`, {
    data: { decision: 'approved' },
  })
  expect(decided.ok(), await decided.text()).toBeTruthy()
}

type Status = {
  modules: {
    id: string
    loaded: { version: string } | null
    available: string[]
    distribution: string | null
  }[]
}

async function helloStatus(page: Page) {
  const s = (await tool(page, 'kernel.module_release_status')) as Status
  const hello = s.modules.find((m) => m.id === 'hello')
  expect(hello, JSON.stringify(s)).toBeTruthy()
  return hello!
}

/** The island client entries the page imported (the dynamic import of IslandHost). */
const islandScripts = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((e) => new URL(e.name).pathname)
      .filter((p) => p.startsWith('/_modules/')),
  )

test.describe('Official modules: hello bundle in the running app', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  test('page, action, endpoint, tool, version swap and rollback with no restart', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const page = await context.newPage()
    // The dev server loads hundreds of modules per page; the browser's default resource-timing
    // buffer (250 entries) fills before a late island entry (the embed's) is recorded.
    await page.addInitScript(() => performance.setResourceTimingBufferSize(100_000))
    const { email } = await registerUser(context, page)
    const owner: CompanyOwnerSwap = await becomeCompanyOwner(email)
    try {
      await test.step('server HTML: layout + page rendered before any JS', async () => {
        const res = await page.request.get('/m/hello')
        expect(res.status()).toBe(200)
        const html = await res.text()
        expect(html).toContain('data-island="hello')
        expect(html).toContain('Hello module</h1>')
        expect(html).toContain('Hello from the hello module.')
        expect(html).toContain('database ok')
        expect(html).toContain('Clicked 0')
      })

      await test.step('the island hydrates: its counter reacts', async () => {
        await gotoHydrated(page, '/m/hello')
        await expect(page.getByRole('heading', { name: 'Hello module' })).toBeVisible()
        const counter = page.getByRole('button', { name: /^Clicked \d+$/ })
        await expect(counter).toHaveText('Clicked 0')
        await expect(async () => {
          await counter.click()
          await expect(counter).not.toHaveText('Clicked 0', { timeout: 500 })
        }).toPass({ timeout: 15_000 })
        expect(
          (await islandScripts(page)).some((p) => p.startsWith('/_modules/hello/0.1.0/')),
        ).toBe(true)
      })

      await test.step('use:enhance greet: result and fail() message with no full reload', async () => {
        await page.evaluate(
          () => ((window as unknown as { __noReload: boolean }).__noReload = true),
        )
        await page.getByRole('textbox', { name: 'Name' }).fill('Ada')
        await page.getByRole('button', { name: 'Greet' }).click()
        await expect(page.getByText('Hello, Ada!')).toBeVisible()
        await page.getByRole('textbox', { name: 'Name' }).fill('')
        await page.getByRole('button', { name: 'Greet' }).click()
        await expect(page.getByText('Name is required')).toBeVisible()
        expect(
          await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload),
        ).toBe(true)
      })

      await test.step('param page and endpoint', async () => {
        await gotoHydrated(page, '/m/hello/Grace')
        await expect(page.getByText('Hello, Grace!')).toBeVisible()
        const ping = await page.request.get('/api/m/hello/ping')
        expect(ping.status()).toBe(200)
        expect(await ping.json()).toEqual({ pong: true })
      })

      await test.step('§13 navigation lifecycle: the guard page blocks leaving while its box is ticked', async () => {
        await gotoHydrated(page, '/m/hello/guard')
        await expect(page.getByTestId('hello-guard-arrived')).not.toHaveText('arrived by …')
        await page.getByRole('checkbox', { name: 'Unsaved changes' }).check()
        await page.getByRole('link', { name: 'Back to hello' }).click()
        await expect(page.getByTestId('hello-guard-blocked')).toHaveText('blocked 1')
        expect(new URL(page.url()).pathname).toBe('/m/hello/guard')
        await page.getByRole('checkbox', { name: 'Unsaved changes' }).uncheck()
        await page.getByRole('link', { name: 'Back to hello' }).click()
        await page.waitForURL('**/m/hello')
        await expect(page.getByRole('button', { name: /^Clicked \d+$/ })).toBeVisible()
      })

      await test.step('§13 shell flags: a module page whose load sets shell.callTab shows without the shell', async () => {
        await gotoHydrated(page, '/m/hello')
        await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
        await gotoHydrated(page, '/m/hello/call')
        await expect(page.getByTestId('hello-call-tab')).toHaveText(
          'In hello room, without the shell',
        )
        await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
      })

      await test.step("§13 client services: an island follows the core's presence focus", async () => {
        await gotoHydrated(page, '/m/hello/presence')
        const focus = page.getByTestId('hello-focus')
        await expect(focus).toHaveText('focus: none')
        // The island sets the CORE keeper; its own view changes only through the core's service.
        await expect(async () => {
          await page.getByRole('button', { name: 'Open hello-file' }).click()
          await expect(focus).toHaveText('focus: drive_file hello-file', { timeout: 500 })
        }).toPass({ timeout: 15_000 })
        await page.getByRole('button', { name: 'Close it' }).click()
        await expect(focus).toHaveText('focus: none')
      })

      await test.step('the tool hello.greet through the registry (via its hello.greeter port), once hello is switched on', async () => {
        await toolApprovedIfAsked(page, 'kernel.module_activate', { module_id: 'hello' })
        expect(await tool(page, 'hello.greet', { name: 'Linus' })).toEqual({
          greeting: 'Hello, Linus!',
        })
      })

      await test.step('embed hello.card on a core page: server HTML, hydration, action, host refresh', async () => {
        const res = await page.request.get('/e2e-harness/embed')
        expect(res.status()).toBe(200)
        const html = await res.text()
        expect(html).toContain('data-embed="hello.card"')
        expect(html).toContain('Hello card</h2>')
        expect(html).toContain('On /e2e-harness/embed')

        await gotoHydrated(page, '/e2e-harness/embed')
        const cardCounter = page.getByRole('button', { name: /^Card clicked \d+$/ })
        await expect(async () => {
          await cardCounter.click()
          await expect(cardCounter).not.toHaveText('Card clicked 0', { timeout: 500 })
        }).toPass({ timeout: 15_000 })
        expect(
          (await islandScripts(page)).some((p) =>
            p.startsWith('/_modules/hello/0.1.0/client/embed-card'),
          ),
        ).toBe(true)

        const hostLoads = async () =>
          Number((await page.getByTestId('host-loads').textContent())?.replace(/\D+/g, ''))
        const greeted = async () =>
          Number((await page.getByTestId('hello-card-greeted').textContent())?.replace(/\D+/g, ''))
        const loadsBefore = await hostLoads()
        const greetedBefore = await greeted()
        await page.evaluate(
          () => ((window as unknown as { __noReload: boolean }).__noReload = true),
        )
        const posted = page.waitForRequest(
          (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/_embed/hello/card',
        )
        await page.getByRole('textbox', { name: 'Card name' }).fill('Ada')
        await page.getByRole('button', { name: 'Greet from card' }).click()
        await posted
        await expect(page.getByTestId('hello-card').getByText('Hello, Ada!')).toBeVisible()
        await expect(page.getByTestId('hello-card-greeted')).toHaveText(
          `Greeted ${greetedBefore + 1}`,
        )
        expect(await hostLoads()).toBeGreaterThan(loadsBefore)
        await page.getByRole('textbox', { name: 'Card name' }).fill('')
        await page.getByRole('button', { name: 'Greet from card' }).click()
        await expect(page.getByTestId('hello-card').getByText('Name is required')).toBeVisible()
        expect(
          await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload),
        ).toBe(true)
      })

      await test.step('status: 0.1.0 loaded, 0.2.0 available', async () => {
        const hello = await helloStatus(page)
        expect(hello.loaded?.version).toBe('0.1.0')
        expect(hello.distribution).toBe('0.1.0')
        expect(hello.available).toEqual(expect.arrayContaining(['0.1.0', '0.2.0']))
      })

      await test.step('install 0.2.0 (approved): the v2 page is served live', async () => {
        await toolWithApproval(page, 'kernel.module_release_install', {
          id: 'hello',
          version: '0.2.0',
        })
        expect((await helloStatus(page)).loaded?.version).toBe('0.2.0')
        const html = await (await page.request.get('/m/hello')).text()
        expect(html).toContain('Hello module v2</h1>')
        await gotoHydrated(page, '/m/hello')
        await expect(page.getByRole('heading', { name: 'Hello module v2' })).toBeVisible()
        const counter = page.getByRole('button', { name: /^Clicked \d+$/ })
        await expect(async () => {
          await counter.click()
          await expect(counter).not.toHaveText('Clicked 0', { timeout: 500 })
        }).toPass({ timeout: 15_000 })
        const scripts = await islandScripts(page)
        expect(
          scripts.some((p) => p.startsWith('/_modules/hello/0.2.0/')),
          scripts.join('\n'),
        ).toBe(true)
        expect(
          scripts.some((p) => p.startsWith('/_modules/hello/0.1.0/')),
          scripts.join('\n'),
        ).toBe(false)
        // The embed on the core page is v2 now, with the port-backed tool still answering.
        expect(await (await page.request.get('/e2e-harness/embed')).text()).toContain(
          'Hello card v2</h2>',
        )
        await gotoHydrated(page, '/e2e-harness/embed')
        await expect(page.getByRole('heading', { name: 'Hello card v2' })).toBeVisible()
        expect(await tool(page, 'hello.greet', { name: 'Ada' })).toEqual({
          greeting: 'Hello, Ada!',
        })
      })

      await test.step('rollback (approved): 0.1.0 is back', async () => {
        await toolWithApproval(page, 'kernel.module_release_rollback', { id: 'hello' })
        expect((await helloStatus(page)).loaded?.version).toBe('0.1.0')
        const html = await (await page.request.get('/m/hello')).text()
        expect(html).toContain('Hello module</h1>')
        expect(html).not.toContain('module v2')
      })
    } finally {
      await owner.restore()
      await context.close()
    }
  })
})
