import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bindTestPageActions, bindTestPageHost } from 'eigen-sdk/official/test-kernel'

// The SDK's page host and page actions (the core's in the app): the one error shape.
bindTestPageActions()
import { GuideError } from '../../../guide/types'

const { executeMock } = vi.hoisted(() => ({ executeMock: vi.fn() }))

// The SDK's page host runs the tool (the core's registry in the app); the spec's double records it.
bindTestPageHost({ run: (tool, input, call) => executeMock(tool, input, call) })

const { executeBrandTool } = await import('./handler')

describe('executeBrandTool errors (wish 9c014cdd)', () => {
  beforeEach(() => {
    executeMock.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('an upstream GuideError (the AI timed out) is a 502 with the plain sentence and agent instructions', async () => {
    executeMock.mockRejectedValue(new GuideError('upstream', 'The company’s AI took too long to answer, so the check stopped.'))
    const res = await executeBrandTool('brand.guide_review', { step: 'purpose' }, { id: 'u1' })
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.message).toContain('took too long')
    expect(body.error).toContain('took too long')
    expect(body.agent.tool).toBe('brand.guide_review')
  })

  it('an unmapped error is never rethrown raw: a 500 in the one error shape, with next steps', async () => {
    executeMock.mockRejectedValue(new Error('something internal'))
    const res = await executeBrandTool('brand.guide_review', { step: 'purpose' }, { id: 'u1' })
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.message).not.toContain('something internal')
    expect(body.error).toBe(body.message)
    expect(body.agent.tool).toBe('brand.guide_review')
    expect(body.agent.nextSteps.join(' ')).toContain('brand.guide_review failed')
  })
})
