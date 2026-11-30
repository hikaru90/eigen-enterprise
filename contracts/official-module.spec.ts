import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULE_FORMAT, officialModuleAssetUrl, officialModuleJson } from './official-module'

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
  it('names client assets under /_modules/<id>/<version>/', () => {
    expect(officialModuleAssetUrl('contacts', '1.4.3', 'client/people.js')).toBe('/_modules/contacts/1.4.3/client/people.js')
  })
})
