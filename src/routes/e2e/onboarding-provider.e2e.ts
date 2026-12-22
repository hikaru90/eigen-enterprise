import { expect, test, type Page } from './e2e-test'
import { becomeCompanyOwner, type CompanyOwnerSwap } from './company-owner'
import { registerUser } from './test-helpers'

/** The dashboard's notice while AI is not connected (the setup tour never asks for a provider). */
const PROVIDER_PROMPT = 'AI is not connected yet'

/**
 * Connecting an own endpoint, driven through the SERVER CONTRACT with the session-shared request
 * context (deterministic — no UI typing races): an owner without working AI gets the dashboard's
 * notice, a connected one the assistant. The setup tour has no provider step (owner, 2026-12-22).
 *
 * All external provider calls resolve against scripts/mock-gateway.mjs.
 */

// Must match the mock gateway port playwright's webServer starts (playwright.config.ts).
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`

async function expectChatVisible(page: Page): Promise<void> {
  await expect(page.getByTestId('assistant-bar-input')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(PROVIDER_PROMPT)).not.toBeVisible()
}

async function expectProviderNotice(page: Page): Promise<void> {
  await expect(page.getByText(PROVIDER_PROMPT)).toBeVisible({ timeout: 15_000 })
}

async function postJson(page: Page, path: string, data: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await page.request.post(path, { data })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { status: res.status(), body }
}

const CHAT_MODEL = 'mock-chat-model'
const EMBED_MODEL = 'mock-embed-model'

/** Phase-1e: the welcome tour gates `/` for production users — finish it via the API
 * when the test's subject is the provider, not the tour. */
async function completeWelcomeViaApi(page: Page): Promise<void> {
  const done = await postJson(page, '/api/onboarding/welcome', {})
  expect(done.status).toBe(200)
  expect(done.body.ok).toBe(true)
  // The open page rendered before the flag flipped — reload so the load re-runs.
  await page.goto('/')
}

async function saveApiKeyViaApi(page: Page, provider = 'mockgroq'): Promise<void> {
  const saved = await postJson(page, '/api/onboarding/provider', {
    provider,
    baseUrl: GATEWAY_BASE_URL,
    apiKey: `e2e-key-${Date.now()}`,
    modelChat: CHAT_MODEL,
    modelEmbedding: EMBED_MODEL,
  })
  expect(saved.status).toBe(200)
  expect(saved.body.ok).toBe(true)
}

test.describe('nucleus first-run onboarding', () => {
  // The provider is the owner's: the company's provider is the one every
  // member's turns run on. Each test signs up the company owner.
  let owner: CompanyOwnerSwap | null = null
  test.afterEach(async () => {
    await owner?.restore()
    owner = null
  })

  async function registerOwner(page: Page, context: Parameters<typeof registerUser>[0]): Promise<void> {
    const { email } = await registerUser(context, page, { emailDomain: 'test.eigenlabs.dev' })
    owner = await becomeCompanyOwner(email)
  }

  test('harness user opens straight into the chat — never the notice', async ({
    page,
    context,
  }) => {
    await registerUser(context, page)
    await expectChatVisible(page)
  })

  test('unconfigured deployment: the dashboard says AI is not connected; key saved, then chat via the gateway', async ({
    page,
    context,
  }) => {
    await registerOwner(page, context)
    await completeWelcomeViaApi(page)
    await expectProviderNotice(page)

    const saved = await postJson(page, '/api/onboarding/provider', {
      provider: 'mockgroq',
      baseUrl: GATEWAY_BASE_URL,
      apiKey: `e2e-key-${Date.now()}`,
      modelChat: CHAT_MODEL,
      modelEmbedding: EMBED_MODEL,
    })
    expect(saved.status).toBe(200)
    expect(saved.body.ok).toBe(true)

    const chat = await page.request.post('/api/chat', {
      data: { message: 'Say hello to the test.' },
      headers: { accept: 'application/x-ndjson' },
    })
    const body = await chat.text()
    expect(body).toContain('Hello from mock gateway')
  })

  test('once credentials exist the notice never comes back', async ({ page, context }) => {
    await registerOwner(page, context)
    await completeWelcomeViaApi(page)

    await saveApiKeyViaApi(page)

    // Tour done + provider works: the chat IS the homepage — on every re-entry.
    await page.goto('/')
    await expectChatVisible(page)
    await page.goto('/')
    await expectChatVisible(page)

    // Settings shows the minimal Eigen Enterprise page — no wizard, no eigen tabs.
    await page.goto('/settings')
    await expect(page.getByTestId('settings-account')).toBeVisible()
    await expect(page.getByTestId('welcome-wizard')).not.toBeVisible()
    // Appearance is back as one section: the Light · Dark · System switch (contribute 41ad3156).
    await expect(page.getByTestId('settings-appearance')).toBeVisible()
    await expect(page.getByText('Danger zone')).not.toBeVisible()

    // Back home: still the chat. (The ONE designed way back to the wizard is
    // the homepage settings cog — covered in onboarding-welcome.e2e.ts.)
    await page.goto('/')
    await expectChatVisible(page)
  })
})
