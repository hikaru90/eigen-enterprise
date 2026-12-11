import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULE_FORMAT, bundleHostSurface, officialModuleAssetUrl, officialModuleJson } from './official-module'

const ok = {
  format: OFFICIAL_MODULE_FORMAT,
  id: 'contacts',
  version: '1.4.3',
  coreApi: '^1.0.0',
  hostSurface: 'a'.repeat(64),
  commit: 'b'.repeat(40),
  mounts: [
    { prefix: '/m/email/people', kind: 'page' },
    { prefix: '/api/contacts', kind: 'api' },
  ],
  css: ['app.css'],
  migrations: ['0001_contacts_notes'],
}

describe('officialModuleJson', () => {
  it('accepts a well-formed module.json', () => {
    expect(officialModuleJson.parse(ok)).toEqual(ok)
  })
  it('refuses unknown fields, a non-caret core range, a bad prefix or version', () => {
    expect(() => officialModuleJson.parse({ ...ok, extra: 1 })).toThrow()
    expect(() => officialModuleJson.parse({ ...ok, coreApi: '>=1.0.0' })).toThrow()
    expect(() => officialModuleJson.parse({ ...ok, mounts: [{ prefix: '/m/[id]', kind: 'page' }] })).toThrow()
    expect(() => officialModuleJson.parse({ ...ok, mounts: [{ prefix: 'm/email', kind: 'page' }] })).toThrow()
    expect(() => officialModuleJson.parse({ ...ok, version: '1.4' })).toThrow()
  })
  it('a bundle on the SDK only carries no hostSurface; one using the host surface must carry it', () => {
    const { hostSurface: _h, ...noSurface } = ok
    const sdkOnly = { ...noSurface, usesHostSurface: false }
    expect(officialModuleJson.parse(sdkOnly)).toEqual(sdkOnly)
    expect(bundleHostSurface(officialModuleJson.parse(sdkOnly))).toBeNull()
    expect(bundleHostSurface(officialModuleJson.parse({ ...ok, usesHostSurface: true }))).toBe('a'.repeat(64))
    expect(bundleHostSurface(officialModuleJson.parse(ok))).toBe('a'.repeat(64))
  })
  it('refuses an inconsistent module.json (host-surface flag against hash)', () => {
    const { hostSurface: _h, ...noSurface } = ok
    expect(() => officialModuleJson.parse({ ...ok, usesHostSurface: false })).toThrow(/must carry no hostSurface/)
    expect(() => officialModuleJson.parse({ ...noSurface, usesHostSurface: true })).toThrow(/must carry hostSurface/)
    expect(() => officialModuleJson.parse(noSurface)).toThrow(/must carry hostSurface/)
  })
  it('names client assets under /_modules/<id>/<version>/', () => {
    expect(officialModuleAssetUrl('contacts', '1.4.3', 'client/people.js')).toBe('/_modules/contacts/1.4.3/client/people.js')
  })
})
