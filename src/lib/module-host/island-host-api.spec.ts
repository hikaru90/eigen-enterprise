import { describe, expect, it, vi } from 'vitest'

vi.mock('$app/forms', () => ({ applyAction: vi.fn(), deserialize: vi.fn() }))
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidateAll: vi.fn() }))
vi.mock('./island-public-env', () => ({ publicEnv: {} }))

import { createIslandHostApi, embedActionUrl } from './island-host-api'

const noop = async () => {}

describe('island host API: coreData', () => {
  it("returns the core's current page.data without the island payload, read on every call", () => {
    let data: Record<string, unknown> = { shell: { user: 'u1' }, island: { id: 'contacts' } }
    const api = createIslandHostApi({
      goto: noop,
      invalidateAll: noop,
      applyAction: noop,
      deserialize: () => ({ type: 'success', status: 200 }),
      publicEnv: {},
      pageData: () => data,
      fetch,
      sync: noop,
    })
    expect(api.coreData()).toEqual({ shell: { user: 'u1' } })
    data = { shell: { user: 'u2' }, island: { id: 'contacts' }, other: 1 }
    expect(api.coreData()).toEqual({ shell: { user: 'u2' }, other: 1 })
  })
})

describe('island host API: embed form posts (plan/phase-module-releases.md §11)', () => {
  it('embedActionUrl sends a post to the host page itself to the embed route, anything else as written', () => {
    const host = 'https://os.test/settings/company?tab=1'
    expect(embedActionUrl('https://os.test/settings/company?/greet', host, '/_embed/hello/card')).toBe(
      'https://os.test/_embed/hello/card?/greet',
    )
    expect(embedActionUrl('?/greet', host, '/_embed/hello/card')).toBe('https://os.test/_embed/hello/card?/greet')
    expect(embedActionUrl('/api/x', host, '/_embed/hello/card')).toBe('https://os.test/api/x')
    expect(embedActionUrl('https://other.test/settings/company?/greet', host, '/_embed/hello/card')).toBe(
      'https://other.test/settings/company?/greet',
    )
  })
})
