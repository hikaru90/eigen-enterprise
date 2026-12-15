import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'

const { executeMock, ownerRunMock, roleMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
  ownerRunMock: vi.fn(),
  roleMock: vi.fn(),
}))

vi.mock('$lib/server/boot', () => ({ appKernel: async () => ({ registry: { execute: executeMock } }) }))
vi.mock('$lib/server/website/owner-run', () => ({ ownerRun: ownerRunMock }))
vi.mock('$lib/server/auth/user-role', async (actual) => ({
  ...(await actual<typeof import('$lib/server/auth/roles')>()),
  getUserRole: roleMock,
}))

import { loadAiReplyBudget, setAiReplyBudgetAction } from './ai-reply-budget-page'

const VIEW = { amount: 0.05, currency: 'EUR', maxSteps: 12 }

function formEvent(userId: string | null, fields: Record<string, string>) {
  const body = new FormData()
  for (const [k, v] of Object.entries(fields)) body.set(k, v)
  return {
    locals: { user: userId ? { id: userId } : null },
    request: new Request('http://x/settings/llm?/setAiReplyBudget', { method: 'POST', body }),
  } as never
}

describe('Settings › AI: most one answer may cost (a client of the registry tools)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    executeMock.mockResolvedValue(VIEW)
    ownerRunMock.mockImplementation(async (_user, _tool, input: { amount: number }) => ({ ...VIEW, amount: input.amount }))
  })

  it('an admin reads it through settings.ai_reply_budget_get, as that person; a member gets nothing', async () => {
    roleMock.mockResolvedValue('admin')
    expect(await loadAiReplyBudget('u-ali')).toEqual(VIEW)
    const [tool, input, ctx] = executeMock.mock.calls[0]!
    expect(tool).toBe('settings.ai_reply_budget_get')
    expect(input).toEqual({})
    expect(ctx.principal).toMatchObject({ id: 'u-ali', kind: 'human' })
    roleMock.mockResolvedValue('member')
    expect(await loadAiReplyBudget('u-mia')).toBeNull()
    expect(executeMock).toHaveBeenCalledTimes(1)
  })

  it('an admin sets it through settings.ai_reply_budget_set', async () => {
    roleMock.mockResolvedValue('admin')
    expect(await setAiReplyBudgetAction(formEvent('u-ali', { amount: '0.20' }))).toEqual({ replyBudgetMessage: 'Saved.' })
    expect(ownerRunMock).toHaveBeenCalledWith({ id: 'u-ali' }, 'settings.ai_reply_budget_set', { amount: 0.2 })
  })

  it('a member is refused before the registry is asked', async () => {
    roleMock.mockResolvedValue('member')
    expect(await setAiReplyBudgetAction(formEvent('u-mia', { amount: '5' }))).toMatchObject({ status: 403 })
    expect(ownerRunMock).not.toHaveBeenCalled()
  })

  it('empty, text, zero or a negative amount is a plain 400, never saved', async () => {
    roleMock.mockResolvedValue('owner')
    for (const amount of ['', 'abc', '0', '-2']) {
      expect(await setAiReplyBudgetAction(formEvent('u-ada', { amount }))).toMatchObject({ status: 400 })
    }
    expect(ownerRunMock).not.toHaveBeenCalled()
  })

  it('what the tool refuses as invalid input is shown, not thrown', async () => {
    roleMock.mockResolvedValue('owner')
    ownerRunMock.mockRejectedValue(new KernelError('invalid_input', 'amount: too many decimals'))
    expect(await setAiReplyBudgetAction(formEvent('u-ada', { amount: '0.055' }))).toMatchObject({ status: 400 })
  })
})
