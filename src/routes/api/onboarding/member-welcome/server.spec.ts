import { beforeEach, describe, expect, it, vi } from 'vitest'

const { stateMock, seedMock, completeMock, companyNameMock, getDbMock } = vi.hoisted(() => ({
  stateMock: vi.fn(),
  seedMock: vi.fn(),
  completeMock: vi.fn(),
  companyNameMock: vi.fn(),
  getDbMock: vi.fn(() => ({ db: true })),
}))

vi.mock('$lib/server/onboarding/member-first-run', async (orig) => ({
  ...(await orig<typeof import('$lib/server/onboarding/member-first-run')>()),
  memberFirstRunState: stateMock,
  seedMemberWelcomeTurn: seedMock,
}))
vi.mock('$lib/server/onboarding/welcome', () => ({ completeWelcomeOnboarding: completeMock }))
vi.mock('$lib/server/overview/sources', () => ({ foundingCompanyName: companyNameMock }))
vi.mock('$lib/server/db', () => ({ getDb: getDbMock }))
vi.mock('$lib/server/db/auth-db', () => ({ authDb: {} }))

import { POST } from './+server'

function event(user: Record<string, unknown> | null = { id: 'm1', email: 'bea@x.test', name: 'Bea New', firstName: 'Bea' }) {
  return { locals: { user } } as unknown as Parameters<typeof POST>[0]
}

describe('POST /api/onboarding/member-welcome', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    getDbMock.mockReturnValue({ db: true })
    completeMock.mockResolvedValue(undefined)
    seedMock.mockResolvedValue({ sessionId: 's1' })
    companyNameMock.mockResolvedValue('Cerberus Blue')
  })

  it('returns 401 when signed out', async () => {
    const res = await POST(event(null))
    expect(res.status).toBe(401)
    expect(completeMock).not.toHaveBeenCalled()
  })

  it('with a working provider: seeds the brain’s fixed welcome into the member’s chat, completes, hands off to the brain', async () => {
    stateMock.mockResolvedValue({ pending: true, providerReady: true })
    const res = await POST(event())
    expect(await res.json()).toEqual({ ok: true, handoff: 'brain' })
    expect(seedMock).toHaveBeenCalledTimes(1)
    const [, userId, text] = seedMock.mock.calls[0]!
    expect(userId).toBe('m1')
    expect(text).toContain('Welcome, Bea.')
    expect(text).toContain('Cerberus Blue')
    expect(completeMock).toHaveBeenCalledWith('m1')
  })

  it('without a provider: completes and hands off to Messages — no brain turn', async () => {
    stateMock.mockResolvedValue({ pending: true, providerReady: false })
    const res = await POST(event())
    expect(await res.json()).toEqual({ ok: true, handoff: 'messages' })
    expect(seedMock).not.toHaveBeenCalled()
    expect(completeMock).toHaveBeenCalledWith('m1')
  })

  it('a second call (or the owner) seeds nothing and changes nothing', async () => {
    stateMock.mockResolvedValue({ pending: false, providerReady: true })
    const res = await POST(event())
    expect(await res.json()).toEqual({ ok: true, handoff: 'brain' })
    expect(seedMock).not.toHaveBeenCalled()
    expect(completeMock).not.toHaveBeenCalled()
  })

  it('fails loud when the seed fails: the first-run is not marked done', async () => {
    stateMock.mockResolvedValue({ pending: true, providerReady: true })
    seedMock.mockRejectedValue(new Error('db down'))
    await expect(POST(event())).rejects.toThrow('db down')
    expect(completeMock).not.toHaveBeenCalled()
  })
})
