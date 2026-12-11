import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TestLlmNotConfiguredError, bindTestPageActions, bindTestPageHost, officialTestContext } from 'eigen-sdk/official/test-kernel'

// The SDK's page host and page actions (the core's in the app): the one error shape.
bindTestPageHost()
bindTestPageActions()
import { bindBrandContext } from '../../../../../context'
import { InMemoryBrandStore } from '../../../../../store'

/** The texts endpoint over the real suggest path with a scripted gateway. */

const { gateway, state } = vi.hoisted(() => ({ gateway: vi.fn(), state: { brand: null as unknown } }))

vi.mock('../../../../../store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  defaultBrandStore: () => state.brand,
}))

// The gateway is the module context's ctx.llm (onCompanyProvider runs the call as is in the test kernel).
bindBrandContext(officialTestContext({ moduleId: 'brand', llm: { chat: (input) => gateway(input) } }))

const { POST } = await import('./+server')

const call = (body: unknown, user: { id: string } | null = { id: 'ana' }) =>
  POST({
    locals: { user },
    request: new Request('http://x/', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  } as never)

const variants = [1, 2, 3].map((n) => ({ headline: `H${n}`, body: `B${n}`, cta: `C${n}` }))

describe('POST /api/brand/material/texts', () => {
  beforeEach(() => {
    gateway.mockReset()
    state.brand = new InMemoryBrandStore()
  })

  it('returns three variants from one gateway call, as the person', async () => {
    gateway.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({ variants }) } }] })
    const res = await call({ formatId: 'flyer-a5', brief: 'Open day on 3 May' })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ formatId: 'flyer-a5', locale: null, voice: false, variants })
    expect(gateway.mock.calls[0][0]).toMatchObject({ userId: 'ana', task: 'branding.material_texts', responseFormat: 'json_object' })
  })

  it('no AI provider → 503 with the plain sentence and an agent report', async () => {
    gateway.mockRejectedValueOnce(new TestLlmNotConfiguredError('none'))
    const res = await call({ formatId: 'flyer-a5' })
    expect(res.status).toBe(503)
    const body = (await res.json()) as { message: string; agent: { attempted: string } }
    expect(body.message).toMatch(/no AI provider set up yet/)
    expect(body.agent.attempted).toBe('Writing texts for brand material (Brand › Material)')
  })

  it('an unknown field or format → 400, no gateway call; signed out → 401', async () => {
    expect((await call({ formatId: 'flyer-a5', tone: 'loud' })).status).toBe(400)
    expect((await call({ formatId: 'billboard' })).status).toBe(400)
    expect(gateway).not.toHaveBeenCalled()
    await expect(call({ formatId: 'flyer-a5' }, null)).rejects.toMatchObject({ status: 401 })
  })
})
