import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { isHttpError, type RequestEvent } from '@sveltejs/kit'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { UI_KIT_FORMAT, type OfficialModuleJson } from '../../../contracts/official-module'
import { GET } from './assets'
import { checkUiKit, importServerUiKit, servedUiKit, uiKitUrlFor } from './ui-kit'

let root: string
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ee-ui-kit-'))
  const dir = path.join(root, 'modules-dist/_ui-kit')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'kit.json'),
    JSON.stringify({
      format: UI_KIT_FORMAT,
      svelte: '5.1.0',
      clientSha256: 'c'.repeat(64),
      client: { 'eigen-sdk/official/ui': ['Button'] },
      server: { 'eigen-sdk/official/ui': ['Button'] },
    }),
  )
  writeFileSync(path.join(dir, 'client.js'), 'export function createUiKit() {}')
  writeFileSync(path.join(dir, 'server.mjs'), "export const uiKit = { 'eigen-sdk/official/ui': { Button: 1 } }")
  vi.spyOn(process, 'cwd').mockReturnValue(root)
})
afterAll(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

const URL = `/_modules/_ui-kit/${'c'.repeat(16)}/client.js`
const json = (uiKit?: OfficialModuleJson['uiKit']) => ({ id: 'hello', version: '1.0.0', uiKit }) as OfficialModuleJson
const needs = (names: string[], svelte = '5.1.0') => ({ svelte, client: { 'eigen-sdk/official/ui': names }, server: {} })

describe("the kernel's UI kit", () => {
  it('is served immutable under its content hash, and under no other', async () => {
    const get = (p: string) => GET({ params: { path: p } } as unknown as RequestEvent)
    const res = await get(URL.slice('/_modules/'.length))
    expect(await res.text()).toBe('export function createUiKit() {}')
    expect(res.headers.get('cache-control')).toContain('immutable')
    for (const p of ['_ui-kit/other/client.js', `_ui-kit/${'c'.repeat(16)}/server.mjs`, '_ui-kit/../../x'])
      await expect(get(p)).rejects.toSatisfy((e) => isHttpError(e) && e.status === 404)
  })

  it('goes to the islands of a bundle that takes it, never to one that carries its own', () => {
    expect(uiKitUrlFor(json(needs(['Button'])))).toBe(URL)
    expect(uiKitUrlFor(json())).toBeUndefined()
  })

  it('refuses a bundle that needs what it lacks, naming it; an older bundle passes', () => {
    expect(() => checkUiKit(json(needs(['Button'])))).not.toThrow()
    expect(() => checkUiKit(json())).not.toThrow()
    expect(() => checkUiKit(json(needs(['Button', 'Gone'])))).toThrow(/hello 1\.0\.0 uses what .* eigen-sdk\/official\/ui › Gone \(client\)/)
    expect(() => checkUiKit(json(needs(['Button'], '5.0.0')))).toThrow(/compiled with Svelte 5\.0\.0, but this core runs 5\.1\.0/)
  })

  it('hands modules its server half', async () => {
    expect(await importServerUiKit('1')).toEqual({ 'eigen-sdk/official/ui': { Button: 1 } })
  })

  it('fails loud when the release has none', () => {
    expect(() => servedUiKit(path.join(root, 'nowhere'))).toThrow(/has no UI kit at/)
  })
})
