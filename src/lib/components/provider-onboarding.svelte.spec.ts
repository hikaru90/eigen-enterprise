import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'

vi.mock('$lib/analytics/posthog-client', () => ({
  capture: () => undefined,
}))

import ProviderOnboarding from './provider-onboarding.svelte'

const mounted: Array<() => void> = []

const CATALOG = {
  source: 'models.dev',
  providers: [
    {
      id: 'eurouter',
      name: 'EUrouter',
      baseUrl: 'https://api.eurouter.ai/v1',
      envVar: 'SERVICE_API_KEY_EUROUTER',
      docUrl: null,
      chatModels: [],
      embeddingModels: [],
    },
    {
      id: 'groq',
      name: 'Groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      envVar: 'GROQ_API_KEY',
      docUrl: null,
      chatModels: [{ id: 'llama-3.3-70b', name: 'Llama 3.3 70B' }],
      embeddingModels: [],
    },
    {
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      envVar: 'OPENAI_API_KEY',
      docUrl: null,
      chatModels: [{ id: 'gpt-4o-mini', name: 'GPT-4o mini' }],
      embeddingModels: [{ id: 'qwen3-embedding-8b', name: 'qwen3-embedding-8b' }],
    },
  ],
}

describe('provider-onboarding.svelte', () => {
  // vitest-browser-svelte does not auto-cleanup — stacked components poison strict locators.
  function renderWizard(props: { byokUiEnabled?: boolean }) {
    const result = render(ProviderOnboarding, props)
    mounted.push(() => result.unmount())
    return result
  }
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const path = String(input)
        if (path === '/api/onboarding/catalog') {
          return { ok: true, status: 200, json: async () => CATALOG } as unknown as Response
        }
        return { ok: false, status: 404, json: async () => ({}) } as unknown as Response
      }),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    while (mounted.length) mounted.pop()!()
  })

  it('opens on the provider list: no sign-in is offered (GitHub Copilot ran in the US)', async () => {
    renderWizard({ byokUiEnabled: true })
    await expect.element(page.getByText('Connect your AI provider.')).toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: /EUrouter/ })).toBeInTheDocument()
    await expect.element(page.getByText('Use a subscription I have')).not.toBeInTheDocument()
    await expect.element(page.getByText(/Copilot/)).not.toBeInTheDocument()
    await expect.element(page.getByRole('textbox', { name: 'API key' })).not.toBeInTheDocument()
  })

  it('lists catalog providers and opens the key form with EMPTY model inputs', async () => {
    renderWizard({ byokUiEnabled: true })
    await expect.element(page.getByRole('button', { name: /EUrouter/ })).toBeInTheDocument()
    await page.getByRole('button', { name: /Groq/ }).click()
    const baseUrl = page.getByRole('textbox', { name: 'Base URL' })
    await expect.element(baseUrl).toHaveValue('https://api.groq.com/openai/v1')
    // No implicit default model — explicit selection only. Groq has no embedding
    // models in the catalog: no embedding field, honest note instead.
    const chatModel = page.getByRole('combobox', { name: 'Chat model' })
    await expect.element(chatModel).toHaveValue('')
    await expect
      .element(page.getByRole('combobox', { name: 'Embedding model' }))
      .not.toBeInTheDocument()
  })

  it('shows the embedding model field for embedding-capable providers', async () => {
    renderWizard({ byokUiEnabled: true })
    await page.getByRole('button', { name: /OpenAI/ }).click()
    const embedding = page.getByRole('combobox', { name: 'Embedding model' })
    await expect.element(embedding).toBeInTheDocument()
    await expect.element(embedding).toHaveValue('')
  })

  it('shows the operator hint instead of the flow when the BYOK UI is disabled', async () => {
    renderWizard({ byokUiEnabled: false })
    await expect.element(page.getByText('Connect your AI provider.')).toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: /EUrouter/ })).not.toBeInTheDocument()
  })
})
