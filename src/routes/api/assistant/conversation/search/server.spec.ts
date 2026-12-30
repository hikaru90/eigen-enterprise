import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'

const FOUND = { total: 0, hits: [], next_offset: null }
const { roleMock, executeMock } = vi.hoisted(() => ({
  roleMock: vi.fn(async (): Promise<string | null> => 'member'),
  executeMock: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ total: 0, hits: [], next_offset: null })),
}))

vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock, kernelRolesFor: (role: string) => [role] }))
vi.mock('$lib/server/boot', () => ({ appKernel: async () => ({ registry: { execute: executeMock } }) }))

import { GET } from './+server'

async function call(user: { id: string } | null, search = '?q=Zahnarzt&offset=20') {
  const url = new URL(`http://x/api/assistant/conversation/search${search}`)
  const res = (await GET({ locals: { user }, url } as never)) as Response
  return { status: res.status, body: (await res.json()) as unknown }
}

describe('GET /api/assistant/conversation/search', () => {
  beforeEach(() => vi.clearAllMocks())

  it('refuses anonymous callers and non-members before any search', async () => {
    expect((await call(null)).status).toBe(401)
    roleMock.mockResolvedValueOnce(null)
    expect((await call({ id: 'u-x' })).status).toBe(403)
    expect(executeMock).not.toHaveBeenCalled()
  })

  it('runs assistant.conversation_search as the signed-in person', async () => {
    expect(await call({ id: 'u-mia' })).toEqual({ status: 200, body: FOUND })
    expect(executeMock).toHaveBeenCalledWith(
      'assistant.conversation_search',
      { query: 'Zahnarzt', offset: 20, limit: 20 },
      expect.objectContaining({ principal: { id: 'u-mia', kind: 'human', roles: ['member'] } }),
    )
  })

  it('an input the tool refuses is a 400', async () => {
    executeMock.mockRejectedValueOnce(new KernelError('invalid_input', 'Give a query.'))
    expect((await call({ id: 'u-mia' }, '')).status).toBe(400)
  })
})
