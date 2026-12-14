import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'

const { roleMock, executeMock } = vi.hoisted(() => ({
  roleMock: vi.fn(async (): Promise<string | null> => 'member'),
  executeMock: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({
    spentUsd: 0.1,
    reply: { costUsd: 0.005, tokens: 900, modelCalls: 2, settled: false, parts: [] },
  })),
}))

vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: roleMock,
  kernelRolesFor: (role: string) => [role],
}))
vi.mock('$lib/server/boot', () => ({ appKernel: async () => ({ registry: { execute: executeMock } }) }))

import { GET } from './+server'

const REPLY = '0b6f3c1e-8f55-4c2a-9d0e-6a1b2c3d4e5f'

async function call(user: { id: string } | null, message: string | null = REPLY) {
  const url = new URL(`http://x/api/assistant/reply-cost${message === null ? '' : `?message=${message}`}`)
  const res = (await GET({ locals: { user }, url } as never)) as Response
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe('GET /api/assistant/reply-cost', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    roleMock.mockResolvedValue('member')
  })

  it('refuses anonymous callers, non-members and a call that names no reply', async () => {
    expect((await call(null)).status).toBe(401)
    roleMock.mockResolvedValueOnce(null)
    expect((await call({ id: 'u-x' })).status).toBe(403)
    expect((await call({ id: 'u-mia' }, null)).status).toBe(400)
    expect(executeMock).not.toHaveBeenCalled()
  })

  it('answers the reply’s cost through settings.my_ai_usage, as the person', async () => {
    const { status, body } = await call({ id: 'u-mia' })
    expect(status).toBe(200)
    expect(body).toEqual({ reply: { costUsd: 0.005, tokens: 900, modelCalls: 2, settled: false, parts: [] } })
    expect(executeMock).toHaveBeenCalledWith(
      'settings.my_ai_usage',
      { reply_message_id: REPLY },
      expect.objectContaining({ principal: { id: 'u-mia', kind: 'human', roles: ['member'] } }),
    )
  })

  it('a reply that is not theirs is not found', async () => {
    executeMock.mockRejectedValueOnce(new KernelError('invalid_input', 'No assistant reply of yours.'))
    expect((await call({ id: 'u-mia' })).status).toBe(404)
  })
})
