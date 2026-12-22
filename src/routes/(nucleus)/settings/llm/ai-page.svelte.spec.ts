import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import AiPage from './+page.svelte'

vi.mock('$app/forms', () => ({
  enhance: () => ({ destroy: () => undefined }),
  applyAction: vi.fn(),
  deserialize: vi.fn(),
}))

/**
 * Settings → AI provider (CB1): the "Use eigenInference" switch, a picker per role with every
 * model of the company's own provider, the install's fixed embedding model, and the company's own keys under
 * Advanced. Real Svelte in a real browser; form posts are caught at the submit event.
 */

type Submitted = { action: string; fields: Record<string, string> }
let submitted: Submitted[] = []

function catchSubmits(event: SubmitEvent) {
  event.preventDefault()
  const form = event.target as HTMLFormElement
  const fields: Record<string, string> = {}
  for (const [k, v] of new FormData(form, event.submitter).entries()) fields[k] = String(v)
  submitted.push({ action: form.getAttribute('action') ?? '', fields })
}

beforeEach(() => {
  submitted = []
  document.addEventListener('submit', catchSubmits, true)
})

afterEach(() => {
  document.removeEventListener('submit', catchSubmits, true)
})

const option = (id: string, recommended = false) => ({ id, note: `${id} note`, recommended })

function data(over: Record<string, unknown> = {}, ai: Record<string, unknown> = {}) {
  return {
    isAdmin: true,
    canManageAi: true,
    isOwner: true,
    byokConfigured: false,
    activeProvider: 'endpoint',
    speech: { dictation: { ready: true }, models: [], providerLabel: null },
    memberAiCap: {
      usage: { role: 'owner', capUsd: null, capApplies: false, spentUsd: 0, remainingUsd: null, resetsAt: '2026-11-24T00:00:00.000Z' },
    },
    endpoint: { configured: false, active: true, baseUrl: '', apiKey: '' },
    ai: {
      useEigenInference: true,
      provider: 'endpoint',
      providerLabel: 'api.opper.ai',
      endpointError: null,
      ownModels: [
        { id: '~deepseek/deepseek-flash-latest', kinds: ['chat'], voices: [], chat: true },
        { id: 'vendor/any-model', kinds: ['chat'], voices: [], chat: true },
        { id: 'vendor/speaks', kinds: ['tts'], voices: ['anna', 'ben'], chat: false },
      ],
      ttsVoice: null,
      eigenInferenceAvailable: true,
      embeddingModel: 'qwen/qwen3-embedding-8b',
      slots: [
        {
          slot: 'chat',
          model: '~deepseek/deepseek-flash-latest',
          pick: null,
          options: [option('~deepseek/deepseek-flash-latest', true), option('qwen/qwen3.8-flash')],
          available: true,
        },
        { slot: 'stt', model: 'mistral/voxtral-mini-transcribe-3-0', pick: null, options: [option('mistral/voxtral-mini-transcribe-3-0', true)], available: true },
        {
          slot: 'tts',
          model: 'mistral/voxtral-mini-tts-3-0',
          pick: null,
          options: [option('mistral/voxtral-mini-tts-3-0', true)],
          available: true,
        },
        { slot: 'decision', model: 'ovhcloud/clef-flash', pick: null, options: [option('ovhcloud/clef-flash', true)], available: true },
      ],
      ...ai,
    },
    ...over,
  }
}

const props = (d: ReturnType<typeof data>, form: unknown = null) => ({ data: d, form, params: {} }) as never

describe('Settings → AI provider', () => {
  it('on eigenInference there is no Models section: we choose its models', async () => {
    render(AiPage, props(data()))
    await expect.element(page.getByRole('switch', { name: 'Use eigenInference' })).toHaveAttribute('aria-checked', 'true')
    expect(document.querySelector('[data-testid="model-slots"]')).toBeNull()
    expect(document.querySelector('[data-testid="embedding-slot"]')).toBeNull()
  })

  it('on its own key: one picker per role, each showing the model the company runs on', async () => {
    render(AiPage, props(data({}, { useEigenInference: false })))
    await expect.element(page.getByTestId('slot-chat')).toHaveTextContent('~deepseek/deepseek-flash-latest')
    await expect.element(page.getByTestId('slot-stt')).toHaveTextContent('mistral/voxtral-mini-transcribe-3-0')
    await expect.element(page.getByTestId('slot-tts')).toHaveTextContent('mistral/voxtral-mini-tts-3-0')
    await expect.element(page.getByTestId('slot-decision')).toHaveTextContent('ovhcloud/clef-flash')
  })

  it('a role nobody chose a model for says so', async () => {
    const slots = data().ai.slots.map((slot) => (slot.slot === 'stt' ? { slot: 'stt', model: '', pick: null, options: [], available: false } : slot))
    render(AiPage, props(data({}, { useEigenInference: false, slots })))
    await expect.element(page.getByTestId('slot-stt')).toHaveTextContent('Choose a model')
    await expect.element(page.getByTestId('slot-empty-stt')).toBeInTheDocument()
  })

  it("a known model the endpoint doesn't list is shown as not available, never as another model", async () => {
    const slots = data().ai.slots.map((slot) =>
      slot.slot === 'chat'
        ? { slot: 'chat', model: 'qwen/qwen3.8-flash', pick: 'qwen/qwen3.8-flash', options: [option('~deepseek/deepseek-flash-latest', true)], available: false }
        : slot,
    )
    render(AiPage, props(data({}, { useEigenInference: false, slots })))
    await expect.element(page.getByTestId('slot-chat')).toHaveTextContent('qwen/qwen3.8-flash')
    await expect.element(page.getByTestId('slot-unavailable-chat')).toHaveTextContent(/not available on api\.opper\.ai.*Pick another model/)
  })

  it('the fixed embedding model is shown, not offered; while none is fixed it can be chosen', async () => {
    const fixed = render(AiPage, props(data({}, { useEigenInference: false })))
    const embedding = page.getByTestId('embedding-slot')
    await expect.element(embedding).toHaveTextContent('qwen/qwen3-embedding-8b')
    await expect.element(embedding).toHaveTextContent('Fixed for this install')
    expect(document.querySelector('[data-testid="slot-embedding"]')).toBeNull()
    fixed.unmount()
    render(AiPage, props(data({}, { useEigenInference: false, embeddingModel: null })))
    await expect.element(page.getByTestId('slot-embedding')).toHaveTextContent('Choose a model')
  })

  it('the switch posts the opposite of its state', async () => {
    render(AiPage, props(data()))
    await userEvent.click(page.getByRole('switch', { name: 'Use eigenInference' }))
    expect(submitted).toEqual([{ action: '?/setEigenInference', fields: { on: 'false' } }])
  })

  it('picking any model of the provider saves that role right away', async () => {
    render(AiPage, props(data({}, { useEigenInference: false })))
    await userEvent.click(page.getByTestId('slot-chat'))
    await userEvent.click(page.getByText('vendor/any-model'))
    await vi.waitFor(() => expect(submitted).toEqual([{ action: '?/setSlot', fields: { slot: 'chat', model: 'vendor/any-model' } }]))
  })

  it('a model the list does not have can be typed', async () => {
    render(AiPage, props(data({}, { useEigenInference: false })))
    await userEvent.click(page.getByTestId('slot-chat'))
    await userEvent.fill(page.getByPlaceholder('Search or type a name'), 'my/own')
    await userEvent.click(page.getByTestId('slot-chat-typed'))
    await vi.waitFor(() => expect(submitted).toEqual([{ action: '?/setSlot', fields: { slot: 'chat', model: 'my/own' } }]))
  })

  it('says so when eigenInference is on but this server has no eigenInference yet', async () => {
    render(AiPage, props(data({}, { eigenInferenceAvailable: false })))
    await expect.element(page.getByTestId('eigen-inference-missing')).toBeInTheDocument()
  })

  it('with eigenInference off, Advanced is open and the owner manages the company keys there', async () => {
    render(AiPage, props(data({}, { useEigenInference: false })))
    await expect.element(page.getByRole('switch', { name: 'Use eigenInference' })).toHaveAttribute('aria-checked', 'false')
    await expect.element(page.getByTestId('llm-endpoint')).toBeVisible()
  })

  it('Advanced is one endpoint and key: saving posts exactly the URL and the key', async () => {
    render(AiPage, props(data({}, { useEigenInference: false })))
    await userEvent.fill(page.getByLabelText('Endpoint'), 'https://api.eurouter.ai/v1')
    await userEvent.fill(page.getByLabelText('API key'), 'sk-x')
    await userEvent.click(page.getByRole('button', { name: 'Save', exact: true }))
    expect(submitted).toEqual([
      { action: '?/saveLlmConfig', fields: { baseUrl: 'https://api.eurouter.ai/v1', apiKey: 'sk-x' } },
    ])
  })

  it('Advanced has no provider list, no routing rules and no free-text model fields (CB1)', async () => {
    render(AiPage, props(data({}, { useEigenInference: false })))
    await expect.element(page.getByTestId('llm-endpoint')).toBeVisible()
    expect(document.querySelector('[data-testid="eurouter-rules"]')).toBeNull()
    expect(document.querySelector('a[href^="/settings/llm/byok"]')).toBeNull()
    expect(document.querySelector('input[name="ruleChat"]')).toBeNull()
    expect(document.querySelector('input[name="modelChat"]')).toBeNull()
    expect(document.querySelector('input[name="modelEmbedding"]')).toBeNull()
  })

  it('a saved endpoint shows its URL and whether the company runs on it', async () => {
    render(
      AiPage,
      props(data({ endpoint: { configured: true, active: true, baseUrl: 'https://gw.example/v1', apiKey: 'sk-live' } }, { useEigenInference: false })),
    )
    await expect.element(page.getByLabelText('Endpoint')).toHaveValue('https://gw.example/v1')
    await expect.element(page.getByTestId('llm-endpoint').getByText('Active')).toBeVisible()
  })

  it('an admin sets the daily AI cap per member; an empty field means no cap', async () => {
    render(AiPage, props(data()))
    const field = page.getByLabelText('Dollars per member per day')
    await expect.element(field).toHaveValue(null)
    await userEvent.fill(field, '0.5')
    await userEvent.click(page.getByRole('button', { name: 'Save cap' }))
    expect(submitted).toEqual([{ action: '?/setMemberAiCap', fields: { capUsd: '0.5' } }])
  })

  it('a member sees the cap and their own usage today, and cannot change it', async () => {
    const usage = { role: 'member', capUsd: 1, capApplies: true, spentUsd: 0.25, remainingUsd: 0.75, resetsAt: '2026-11-24T00:00:00.000Z' }
    render(AiPage, props(data({ isAdmin: false, canManageAi: false, isOwner: false, memberAiCap: { usage } })))
    await expect.element(page.getByTestId('member-ai-cap-value')).toHaveTextContent('$1.00 per member per day.')
    await expect.element(page.getByTestId('member-ai-usage')).toHaveTextContent(/Your AI use today\s*\$0\.25 of \$1\.00/)
    await expect.element(page.getByTestId('member-ai-usage-meter-note')).toHaveTextContent(/\$0\.75 left today.*midnight UTC/)
    await expect.element(page.getByRole('meter', { name: 'Your AI use today against the daily cap' })).toHaveAttribute('aria-valuenow', '0.25')
    expect(document.querySelector('input[name="capUsd"]')).toBeNull()
  })

  it('owners and admins set the most one answer may cost (?/setAiReplyBudget)', async () => {
    render(AiPage, props(data({ aiReplyBudget: { amount: 0.05, currency: 'EUR', maxSteps: 12 } })))
    const field = page.getByLabelText('Per answer (EUR)')
    await expect.element(field).toHaveValue(0.05)
    await userEvent.fill(field, '0.1')
    await userEvent.click(page.getByTestId('ai-reply-budget').getByRole('button', { name: 'Save' }))
    expect(submitted).toEqual([{ action: '?/setAiReplyBudget', fields: { amount: '0.1' } }])
  })

  it('a member does not see what one answer may cost', async () => {
    render(AiPage, props(data({ isAdmin: false, canManageAi: false, isOwner: false, aiReplyBudget: null })))
    await expect.element(page.getByRole('switch', { name: 'Use eigenInference' })).toBeInTheDocument()
    expect(document.querySelector('[data-testid="ai-reply-budget"]')).toBeNull()
  })

  it('a member sees the choices but cannot change them, and no keys', async () => {
    render(AiPage, props(data({ isAdmin: false, canManageAi: false, isOwner: false }, { useEigenInference: false })))
    await expect.element(page.getByRole('switch', { name: 'Use eigenInference' })).toBeDisabled()
    await expect.element(page.getByTestId('slot-chat')).toBeDisabled()
    await expect.element(page.getByTestId('advanced-owner-only')).toBeVisible()
    expect(document.querySelector('[data-testid="llm-endpoint"]')).toBeNull()
  })

  it('shows what the server said after a save', async () => {
    render(AiPage, props(data({}, { useEigenInference: false }), { slotMessage: 'Saved: qwen/qwen3.8-flash.' }))
    await expect.element(page.getByText('Saved: qwen/qwen3.8-flash.')).toBeInTheDocument()
  })
})
