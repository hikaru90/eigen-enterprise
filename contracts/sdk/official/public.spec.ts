import { describe, expect, it } from 'vitest'
import * as sdk from './index'
import { CORE_API_VERSION } from '../../core-api-version'

/**
 * Contract test of the public visitor surface (coreApi 1.1, plan/phase-support.md §7): what a module
 * on the SDK relies on. A change here that is not additive needs a major coreApi bump.
 */
describe('SDK public visitor surface (coreApi >= 1.1)', () => {
  it('ships with coreApi 1.1 or later', () => {
    const [major, minor] = CORE_API_VERSION.split('.').map(Number)
    expect(major).toBe(1)
    expect(minor).toBeGreaterThanOrEqual(1)
  })
  it('exports its entry points from eigen-sdk/official', () => {
    expect(sdk.PUBLIC_PREFIX).toBe('/pub')
    expect(sdk.PUBLIC_STATIC_SEGMENT).toBe('static')
    expect([...sdk.PUBLIC_HTTP_METHODS]).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
    for (const fn of ['visitorPrincipal', 'isVisitor', 'definePublicSurface', 'sseResponse'] as const)
      expect(typeof sdk[fn], fn).toBe('function')
  })
  it('a visitor principal has no roles, is frozen and is no member', () => {
    const v = sdk.visitorPrincipal('support', null, 'https://a.example')
    expect(v).toEqual({ kind: 'visitor', moduleId: 'support', visitorToken: null, origin: 'https://a.example', roles: [] })
    expect(Object.isFrozen(v)).toBe(true)
    expect(sdk.isVisitor(v)).toBe(true)
    expect(sdk.actsAsMember(v as never)).toBe(false)
    expect(() => sdk.visitorPrincipal('', null, null)).toThrow()
  })
  it('the CSRF rule leaves /pub to the public host (it checks origins itself)', () => {
    expect(sdk.isCsrfExempt('/pub/support/api/x')).toBe(true)
  })
})
