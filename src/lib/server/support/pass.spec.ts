import { describe, expect, it } from 'vitest'
import { supportPassV1 } from '../../../../ee/src/fleet/protocol'
import { supportBubble, supportPassFromEnv, supportPassSchema } from './pass'

const ok = { pass: 'eyJ2IjoxfQ.c2lnbmF0dXJl', chatOrigin: 'https://one.eigenenterprise.app', siteId: 'site-1' }

describe('support pass (EE_SUPPORT_PASS)', () => {
  it('unset or blank = no pass', () => {
    expect(supportPassFromEnv({})).toBeNull()
    expect(supportPassFromEnv({ EE_SUPPORT_PASS: '  ' })).toBeNull()
  })

  it('reads the pass ee wrote', () => {
    expect(supportPassFromEnv({ EE_SUPPORT_PASS: JSON.stringify(ok) })).toEqual(ok)
  })

  it('fails loud on anything that is no pass', () => {
    expect(() => supportPassFromEnv({ EE_SUPPORT_PASS: '{' })).toThrow(/not JSON/)
    expect(() => supportPassFromEnv({ EE_SUPPORT_PASS: JSON.stringify({ ...ok, chatOrigin: 'http://x.test' }) })).toThrow(/not a support pass/)
    expect(() => supportPassFromEnv({ EE_SUPPORT_PASS: JSON.stringify({ ...ok, pass: 'nodot' }) })).toThrow(/not a support pass/)
    expect(() => supportPassFromEnv({ EE_SUPPORT_PASS: JSON.stringify({ ...ok, extra: 1 }) })).toThrow(/not a support pass/)
  })

  it('accepts and refuses exactly what the fleet protocol does', () => {
    for (const v of [ok, { ...ok, pass: 'a.b.c' }, { ...ok, chatOrigin: 'https://one.eigenenterprise.app/x' }, { ...ok, siteId: '' }])
      expect(supportPassSchema.safeParse(v).success).toBe(supportPassV1.safeParse(v).success)
  })

  it('the bubble loads the widget from the chat origin and carries the person; no pass, no bubble', () => {
    expect(supportBubble(null, { name: 'Ada', email: 'ada@acme.test' })).toBeNull()
    expect(supportBubble(ok, { name: 'Ada', email: 'ada@acme.test' })).toEqual({
      ...ok,
      widgetSrc: 'https://one.eigenenterprise.app/pub/support/static/widget.js',
      name: 'Ada',
      email: 'ada@acme.test',
    })
  })
})
