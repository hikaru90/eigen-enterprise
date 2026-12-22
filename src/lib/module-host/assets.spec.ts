import type { OfficialModuleJson } from '../../../contracts/official-module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { isHttpError, type RequestEvent } from '@sveltejs/kit'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { GET, MODULE_CSS_LAYER_ORDER } from './assets'
import { clearLoadedModules, setLoadedModule } from './mount-table'

let dir: string
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ee-assets-'))
  mkdirSync(path.join(dir, 'client', 'entries'), { recursive: true })
  writeFileSync(path.join(dir, 'client', 'entries', 'page.js'), 'export const hydrate = 1')
  writeFileSync(path.join(dir, 'client', 'app.css'), 'p{}')
  writeFileSync(path.join(dir, 'server.mjs'), 'secret')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => clearLoadedModules())
afterEach(() => clearLoadedModules())

const json = { id: 'hello', version: '1.0.0', mounts: [], css: [] } as unknown as OfficialModuleJson
const mount = () =>
  setLoadedModule({ id: 'hello', version: '1.0.0', json, dir, definition: { manifest: {}, tools: () => [], routes: [] } })
const get = (p: string) => GET({ params: { path: p } } as unknown as RequestEvent)
const status = async (p: string) => {
  try {
    return (await get(p)).status
  } catch (err) {
    if (isHttpError(err)) return err.status
    throw err
  }
}

describe('module assets', () => {
  it('serves client files of the loaded version, immutable, typed by extension', async () => {
    mount()
    const res = await get('hello/1.0.0/client/entries/page.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await res.text()).toBe('export const hydrate = 1')
    expect((await get('hello/1.0.0/client/app.css')).headers.get('content-type')).toBe('text/css; charset=utf-8')
  })

  it("serves a module stylesheet inside the `modules` layer, which ranks after the core's utilities", async () => {
    mount()
    const res = await get('hello/1.0.0/client/app.css')
    const text = await res.text()
    expect(text).toBe(`${MODULE_CSS_LAYER_ORDER}\n@layer modules {\np{}\n}\n`)
    expect(MODULE_CSS_LAYER_ORDER).toBe('@layer properties,theme,base,components,modules-base,utilities,modules;')
    expect(res.headers.get('content-length')).toBe(String(Buffer.byteLength(text)))
  })

  it('404s other versions, unknown modules, files outside client/, traversal and missing files', async () => {
    expect(await status('hello/1.0.0/client/app.css')).toBe(404)
    mount()
    expect(await status('hello/0.9.0/client/app.css')).toBe(404)
    expect(await status('other/1.0.0/client/app.css')).toBe(404)
    expect(await status('hello/1.0.0/server.mjs')).toBe(404)
    expect(await status('hello/1.0.0/client/../server.mjs')).toBe(404)
    expect(await status('hello/1.0.0/client/../../x/client/app.css')).toBe(404)
    expect(await status('hello/1.0.0/client/nope.js')).toBe(404)
    expect(await status('hello/1.0.0/client/entries')).toBe(404)
  })
})
