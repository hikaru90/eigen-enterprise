import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bindTestPageActions, bindTestPageHost } from 'eigen-sdk/official/test-kernel'

// The SDK's page host and page actions (the core's in the app): the one error shape.
bindTestPageActions()
import {
  BROWSER_UNAVAILABLE_MESSAGE,
  BrowserUnavailableError,
  CaptureNavigationError,
} from '../../../../extract/capture-errors'
import { GuideUploadError } from '../../../../extract/guide'

const { executeMock } = vi.hoisted(() => ({ executeMock: vi.fn() }))

// The SDK's page host runs the tool (the core's registry in the app); the spec's double records it.
bindTestPageHost({ run: (tool, input, call) => executeMock(tool, input, call) })

const { executeBrandExtractTool } = await import('./handler')

describe('executeBrandExtractTool', () => {
  beforeEach(() => executeMock.mockReset())

  it('runs the tool as a human admin principal and answers its result', async () => {
    executeMock.mockResolvedValueOnce({ sessionId: 's-1' })
    const response = await executeBrandExtractTool(
      'brand.extract_start',
      { url: 'https://example.com' },
      { id: 'owner-1' },
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ sessionId: 's-1' })
    expect(executeMock).toHaveBeenCalledWith(
      'brand.extract_start',
      { url: 'https://example.com' },
      expect.objectContaining({ principal: { id: 'owner-1', kind: 'human', roles: ['admin'] } }),
    )
  })

  it('answers 503 with the plain message when the server has no browser to capture with', async () => {
    executeMock.mockRejectedValueOnce(new BrowserUnavailableError('/opt/pw/chrome-headless-shell'))
    const response = await executeBrandExtractTool(
      'brand.extract_start',
      { url: 'https://example.com' },
      { id: 'owner-1' },
    )
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      message: BROWSER_UNAVAILABLE_MESSAGE,
      code: 'browser_unavailable',
      error: BROWSER_UNAVAILABLE_MESSAGE,
      agent: { tool: 'brand.extract_start', input: { url: 'https://example.com' } },
    })
  })

  it('answers a site that did not load with 502 and an agent report carrying the browser cause', async () => {
    executeMock.mockRejectedValueOnce(
      new CaptureNavigationError('https://eigenenterprise.app/', new Error('page.goto: Timeout 30000ms exceeded.')),
    )
    const response = await executeBrandExtractTool(
      'brand.extract_start',
      { url: 'https://eigenenterprise.app/' },
      { id: 'owner-1' },
    )
    expect(response.status).toBe(502)
    const body = await response.json()
    expect(body).toMatchObject({
      code: 'capture_navigation_failed',
      agent: { tool: 'brand.extract_start', code: 'CaptureNavigationError' },
    })
    expect(body.agent.cause).toContain('page.goto: Timeout 30000ms exceeded.')
  })

  it('answers a refused brand guide with its own status and sentence', async () => {
    executeMock.mockRejectedValueOnce(
      new GuideUploadError('too_large', '“guide.pdf” is 12.0 MB; PDFs can be at most 10 MB.'),
    )
    const response = await executeBrandExtractTool(
      'brand.extract_guide_start',
      {},
      { id: 'owner-1' },
    )
    expect(response.status).toBe(413)
    await expect(response.json()).resolves.toMatchObject({
      message: '“guide.pdf” is 12.0 MB; PDFs can be at most 10 MB.',
      code: 'too_large',
      error: '“guide.pdf” is 12.0 MB; PDFs can be at most 10 MB.',
      agent: { tool: 'brand.extract_guide_start' },
    })
  })

  it('rethrows any other failure unchanged (no catch-all)', async () => {
    const boom = new Error('gateway down')
    executeMock.mockRejectedValueOnce(boom)
    await expect(
      executeBrandExtractTool('brand.extract_propose', { sessionId: 'x' }, { id: 'owner-1' }),
    ).rejects.toBe(boom)
  })
})
