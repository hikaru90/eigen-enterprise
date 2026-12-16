import { expect, test, type Page } from './e2e-test'
import { becomeCompanyOwner, type CompanyOwnerSwap } from './company-owner'
import { MOCK_ANSWER } from '../../../scripts/mock-gateway-chat.mjs'
import { registerUser, waitForHydration } from './test-helpers'

/**
 * D8 live run view (plan/phase-durable.md D8, software-factory S0): a chat
 * turn runs on the durable engine; two company members open the same run in
 * two browsers and both see its live events (snapshot on connect, then the
 * next turn's batches), and anonymous callers are refused. Since polish P-1
 * the runs are the assistant's conversations: listed at /assistant and in the
 * assistant panel's History tab, each one a page at /assistant/[id].
 */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`

async function connectProvider(page: Page): Promise<void> {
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

async function chat(page: Page, message: string, sessionId?: string): Promise<string> {
  const res = await page.request.post('/api/chat', {
    data: { message, ...(sessionId ? { sessionId } : {}) },
    timeout: 60_000,
  })
  // The mock gateway answers with a native tool call (website.list_pages), then a
  // plain answer once the tool result is back (scripts/mock-gateway-chat.mjs).
  const body = (await res.json()) as { sessionId?: string }
  expect(res.status(), JSON.stringify(body)).toBe(200)
  expect(body.sessionId, JSON.stringify(body)).toBeTruthy()
  return body.sessionId!
}

test.describe('agent runs live view', () => {
  let owner: CompanyOwnerSwap | null = null
  test.afterEach(async () => {
    await owner?.restore()
    owner = null
  })

  test('two members watch the same durable run live', async ({ browser, page, context }) => {
    // The provider is the company's: the member who connects it is the owner.
    const { email } = await registerUser(context, page)
    owner = await becomeCompanyOwner(email)
    await connectProvider(page)

    const marker = `first-turn-${Date.now()}`
    const sessionId = await chat(page, marker)

    const list = await page.request.get('/api/agent/runs')
    expect(list.status()).toBe(200)
    const { runs } = (await list.json()) as {
      runs: Array<{ id: number; conversationKey: string } & Record<string, unknown>>
    }
    const run = runs.find((r) => r.conversationKey.endsWith(`:${sessionId}`))
    expect(run, JSON.stringify(runs)).toBeTruthy()
    // Metadata only: no attribution keys leave the server.
    expect(Object.keys(run!)).not.toContain('providerSessionId')
    expect(Object.keys(run!)).not.toContain('llmUserId')

    // After the first exchange the model names the chat (conversation-title.ts); the mock
    // gateway answers that call with its plain answer. Wait for the name so the UI below
    // shows a settled title: the model-written one, not the first message.
    const aiTitle = MOCK_ANSWER.replace(/[.!?]+$/, '')
    await expect
      .poll(async () => {
        const res = await page.request.get('/api/agent/runs')
        const body = (await res.json()) as { runs: Array<{ id: number; title: string }> }
        return body.runs.find((r) => r.id === run!.id)?.title
      })
      .toMatch(new RegExp(`^${escapeRegExp(aiTitle)}\\.?$`))
    const named = (
      (await (await page.request.get('/api/agent/runs')).json()) as {
        runs: Array<{ id: number; title: string }>
      }
    ).runs.find((r) => r.id === run!.id)!.title

    // Browser A: the assistant panel's History tab lists the conversation and,
    // since it is my own chat, opens it back as the real chat (wish b1790492).
    await page.goto('/m/website')
    // A click before hydration opens nothing.
    await page.waitForFunction(() => document.body.dataset.eigenHydrated === 'true')
    await page.getByTestId('assistant-toggle').click()
    await page.getByTestId('assistant-tab-history').click()
    // Found by its run id (the title is the model-written name, not the first message).
    const historyRow = page.locator(
      `[data-testid="assistant-history-item"][data-run-id="${run!.id}"]`,
    )
    await expect(historyRow).toBeVisible()
    await expect(historyRow.getByTestId('assistant-history-title')).toHaveText(named)
    await historyRow.click()
    await expect(page.getByTestId('assistant-tab-chat')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('assistant-panel').getByText(marker).first()).toBeVisible()
    await page.getByTestId('assistant-close').click()

    // The same list as a linkable page.
    await page.goto('/assistant')
    await waitForHydration(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Your company brain' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Conversations' })).toBeVisible()
    // A readable title, not the agent id and its raw conversation key.
    const row = page.locator(`a[href="/assistant/${run!.id}"]`)
    await expect(row.getByTestId('runs-item-title')).toHaveText(named)
    await expect(row).not.toContainText(run!.conversationKey)
    await row.click()
    await expect(page).toHaveURL(new RegExp(`/assistant/${run!.id}$`))
    await expect(page.getByTestId('run-title')).toHaveText(named)
    await expect(page).toHaveTitle(
      new RegExp(`^${escapeRegExp(named)} · Your company brain · eigenEnterprise$`),
    )

    // Browser B: a second company member in a separate context.
    const otherContext = await browser.newContext()
    const other = await otherContext.newPage()
    await registerUser(otherContext, other)
    await other.goto(`/assistant/${run!.id}`)

    for (const p of [page, other]) {
      const feed = p.getByRole('log', { name: 'Run events' })
      // Snapshot on connect: the committed first turn is already there.
      await expect(feed.getByText(marker)).toBeVisible()
      await expect(p.getByTestId('run-feed-status')).toHaveText(/Idle|Running/)
    }

    // A second turn on the same session = the same durable conversation; both
    // open pages receive it live (no reload).
    const second = `second-turn-${Date.now()}`
    await chat(page, second, sessionId)
    for (const p of [page, other]) {
      const feed = p.getByRole('log', { name: 'Run events' })
      await expect(feed.getByText(second)).toBeVisible()
      await expect(feed.getByText('Run started').last()).toBeVisible()
      await expect(feed.getByText('Run finished').last()).toBeVisible()
      // The native tool call shows up as a tool line that finished.
      await expect(p.getByTestId('run-feed-tool').last()).toContainText('website.list_pages')
      await expect(p.getByTestId('run-feed-tool').last()).toContainText('Done')
      await expect(p.getByTestId('run-feed-status')).toHaveText('Idle')
    }
    await page.screenshot({ path: 'test-results/agent-runs-live-a.png', fullPage: true })
    await other.screenshot({ path: 'test-results/agent-runs-live-b.png', fullPage: true })

    // Anonymous callers are refused (fail closed).
    const anon = await browser.newContext()
    const anonList = await anon.request.get('/api/agent/runs')
    expect(anonList.status()).toBe(401)
    const anonEvents = await anon.request.get(`/api/agent/runs/${run!.id}/events`)
    expect(anonEvents.status()).toBe(401)
    await anon.close()
    await otherContext.close()
  })
})
