import type { ModuleEvent, OfficialModuleJson } from '../../../contracts/official-module'
import { isHttpError, type RequestEvent } from '@sveltejs/kit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DELETE, GET, POST } from './endpoint'
import { clearLoadedModules, setLoadedModule } from './mount-table'

const json: OfficialModuleJson = {
  format: 'eigen.official-module/1',
  id: 'hello',
  version: '1.0.0',
  coreApi: '^1.0.0',
  hostSurface: 'a'.repeat(64),
  commit: 'b'.repeat(40),
  mounts: [{ prefix: '/api/m/hello', kind: 'api' }],
  css: [],
  migrations: [],
}
const event = (pathname: string) =>
  ({ url: new URL(`https://os.test${pathname}`), params: { moduleId: 'hello', path: 'x' } }) as unknown as RequestEvent

beforeEach(() => clearLoadedModules())
afterEach(() => clearLoadedModules())

describe('endpoint host', () => {
  it('404s a path no loaded module owns', async () => {
    const err = await GET(event('/api/m/hello/x')).catch((e: unknown) => e)
    expect(isHttpError(err) && err.status).toBe(404)
  })

  it('calls the method handler with module params; 405 with allow for a missing method', async () => {
    setLoadedModule({
      id: 'hello',
      version: '1.0.0',
      json,
      dir: '/x',
      definition: {
        manifest: {},
        tools: () => [],
        routes: [
          {
            pattern: '/api/m/hello/items/[id]',
            layoutLoads: [],
            endpoint: {
              GET: (e: ModuleEvent) => Response.json(e.params),
              POST: () => new Response('made', { status: 201 }),
            },
          },
        ],
      },
    })
    expect(await (await GET(event('/api/m/hello/items/9'))).json()).toEqual({ id: '9' })
    expect((await POST(event('/api/m/hello/items/9'))).status).toBe(201)
    const res = await DELETE(event('/api/m/hello/items/9'))
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('GET, POST')
  })
})
