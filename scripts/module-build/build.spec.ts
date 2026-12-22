import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fail, json } from '@sveltejs/kit'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HOST_SURFACE_GLOBAL,
  UI_KIT_GLOBAL,
  uiKitDescription,
  uiKitProblem,
  officialModuleJson,
  type IslandProps,
  type OfficialModuleDefinition,
  type UiKit,
} from '../../contracts/official-module'
import { ChangeFeed } from '../../src/lib/svelte/change-feed'

const REPO = path.resolve(import.meta.dirname, '../..')
const FIXTURE = path.join(REPO, 'contracts/fixtures/official-modules/hello')
// Inside the repo, so server.mjs resolves zod & co. from node_modules like a shipped bundle does.
const DIST = path.join(REPO, 'node_modules/.cache/module-build-spec', String(process.pid))
const OUT = path.join(DIST, 'hello/0.1.0')

/** A page island's props; `route` names the page the module's one client entry shows (the page host always passes it). */
const props = (over: Partial<IslandProps>): IslandProps => ({
  data: {},
  layoutData: [{ moduleName: 'Hello' }],
  form: null,
  url: '/m/hello',
  params: {},
  status: 200,
  ...over,
})

let mod: OfficialModuleDefinition
let uiKit: UiKit

beforeAll(async () => {
  execFileSync(
    'node',
    [path.join(REPO, 'scripts/module-build/build.mjs'), '--ui-kit', FIXTURE, '--out', DIST],
    {
      cwd: REPO,
      stdio: 'pipe',
    },
  )
  const surface: Record<string, Record<string, unknown>> = {
    '@sveltejs/kit': { fail, json },
    '$lib/server/db/context': { getDb: () => ({ execute: async () => [{ one: 1 }] }) },
    '$app/forms': { enhance: () => ({ destroy() {} }) },
    '$lib/utils.js': { cn: (...c: unknown[]) => c.filter(Boolean).join(' ') },
    '$app/paths': { resolve: (id: string) => id },
    '$lib/svelte/change-feed': { ChangeFeed },
  }
  // The UI kit reads more of the core than hello does; what no test calls is an empty namespace.
  ;(globalThis as Record<symbol, unknown>)[HOST_SURFACE_GLOBAL] = new Proxy(surface, {
    get: (t, spec) => t[spec as string] ?? {},
  })
  uiKit = ((await import(/* @vite-ignore */ pathToFileURL(path.join(DIST, '_ui-kit/server.mjs')).href)) as { uiKit: UiKit }).uiKit
  ;(globalThis as Record<symbol, unknown>)[UI_KIT_GLOBAL] = uiKit
  mod = (await import(/* @vite-ignore */ pathToFileURL(path.join(OUT, 'server.mjs')).href)).default
}, 120_000)

afterAll(() => {
  delete (globalThis as Record<symbol, unknown>)[UI_KIT_GLOBAL]
  delete (globalThis as Record<symbol, unknown>)[HOST_SURFACE_GLOBAL]
  rmSync(DIST, { recursive: true, force: true })
})

describe('module build: the hello fixture', () => {
  it('writes a module.json valid per the contract, with the lock sha and the migration tags', () => {
    const meta = officialModuleJson.parse(
      JSON.parse(readFileSync(path.join(OUT, 'module.json'), 'utf8')),
    )
    expect(meta).toMatchObject({
      id: 'hello',
      version: '0.1.0',
      // The fixture says ^1.0.0; the kernel serves the UI kit from 1.16.0 on.
      coreApi: '^1.16.0',
      css: ['hello.css'],
    })
    expect(meta.migrations).toEqual(['0000_hello_greetings'])
    const lockSha = createHash('sha256')
      .update(readFileSync(path.join(REPO, 'contracts/host-surface.lock.json')))
      .digest('hex')
    // hello reads the host surface ($lib/*), so it is tied to this core's exact surface.
    expect(meta.usesHostSurface).toBe(true)
    expect(meta.hostSurface).toBe(lockSha)
    expect(existsSync(path.join(OUT, 'migrations/0000_hello_greetings.sql'))).toBe(true)
    expect(JSON.parse(readFileSync(path.join(DIST, 'DISTRIBUTION.json'), 'utf8'))).toEqual({
      modules: { hello: '0.1.0' },
    })
  })

  it('server.mjs exports the definition with routes from the routes/ tree', () => {
    expect(mod.routes.map((r) => r.pattern)).toEqual([
      '/api/m/hello/ping',
      '/m/hello',
      '/m/hello/[name]',
      '/m/hello/call',
      '/m/hello/guard',
      '/m/hello/presence',
    ])
    expect((mod.manifest as { id: string }).id).toBe('hello')
    const hello = mod.routes.find((r) => r.pattern === '/m/hello')!
    expect(hello.layoutLoads).toHaveLength(1)
    // One client entry for all of a module's pages: a layout they share stays mounted between them.
    expect(hello.page?.client).toBe('pages.js')
    expect(new Set(mod.routes.filter((r) => r.page).map((r) => r.page!.client))).toEqual(new Set(['pages.js']))
  })

  it('runs loads (through the host surface), actions, endpoints and tools', async () => {
    const hello = mod.routes.find((r) => r.pattern === '/m/hello')!
    expect(await hello.layoutLoads[0]!({ params: {} })).toEqual({ moduleName: 'Hello' })
    expect(await hello.page!.load!({ params: {} })).toEqual({ dbOk: true })
    const post = (name: string) =>
      new Request('http://x/m/hello?/greet', {
        method: 'POST',
        body: new URLSearchParams({ name }),
      })
    expect(await hello.page!.actions!.greet({ params: {}, request: post('Ada') })).toEqual({
      greeting: 'Hello, Ada!',
    })
    expect(await hello.page!.actions!.greet({ params: {}, request: post('') })).toMatchObject({
      status: 400,
      data: { error: 'Name is required' },
    })
    const ping = mod.routes.find((r) => r.pattern === '/api/m/hello/ping')!
    expect(await (await ping.endpoint!.GET!({ params: {} })).json()).toEqual({ pong: true })
    // The tool reaches hello.greeter through ctx.ports (§11): here, hello's own ports(ctx).
    const provided = (await mod.ports!({})) as Record<string, unknown>
    const ctx = { ports: { get: async (name: string) => provided[name] } }
    const [tool] = (await mod.tools(ctx)) as {
      name: string
      handler: (ctx: unknown, input: unknown) => Promise<unknown>
    }[]
    expect(tool.name).toBe('hello.greet')
    expect(await tool.handler({}, { name: 'Bo' })).toEqual({ greeting: 'Hello, Bo!' })
  })

  it('renders the island (module layout around the page) on the server', () => {
    const hello = mod.routes.find((r) => r.pattern === '/m/hello')!
    const { html } = hello.page!.render(
      props({ data: { dbOk: true }, form: { greeting: 'Hello, Ada!' }, route: '/m/hello' }),
    )
    expect(html).toContain('Hello module')
    expect(html).toContain('Hello from the hello module.')
    expect(html).toContain('database ok')
    expect(html).toContain('Hello, Ada!')
    const named = mod.routes.find((r) => r.pattern === '/m/hello/[name]')!
    expect(named.page!.render(props({ data: { text: 'Hello, Cy!' }, route: '/m/hello/[name]' })).html).toContain('Hello, Cy!')
  })

  it("server render: $app/state's page.data is the core's layout data (coreData) + the module's", () => {
    const named = mod.routes.find((r) => r.pattern === '/m/hello/[name]')!
    const inShell = named.page!.render({
      ...props({ data: { text: 'Hi' }, route: '/m/hello/[name]' }),
      coreData: { shell: { user: 'u1' } },
    })
    expect(inShell.html).toContain('inside the shell')
    expect(named.page!.render(props({ data: { text: 'Hi' }, route: '/m/hello/[name]' })).html).not.toContain(
      'inside the shell',
    )
  })

  it('writes one client entry for all pages and the module css', () => {
    for (const r of mod.routes.filter((r) => r.page)) {
      const entry = readFileSync(path.join(OUT, 'client', r.page!.client), 'utf8')
      expect(entry).toMatch(/^export async function createIsland\(/)
    }
  })

  it("puts only the utilities the core's own CSS lacks above it: a re-emitted core utility (.hidden after md:block) would override the core's variants", () => {
    const css = readFileSync(path.join(OUT, 'client/hello.css'), 'utf8')
    expect(css).toContain('.tracking-\\[0\\.0137em\\]')
    // What the core's sheet has goes below the core's own utilities, never beside or above them.
    const [base, own] = [css.indexOf('@layer modules-base{'), css.indexOf('@layer modules{')]
    expect(base).toBeGreaterThan(0)
    expect(own).toBeGreaterThan(base)
    expect(css.slice(base, own)).toMatch(/\.flex\{/)
    expect(css.slice(own)).not.toMatch(/\.flex\{/)
  })

  it("opens the module css with the core's layer order, so a module sheet in <head> before the core's never puts base (preflight) above utilities", () => {
    const css = readFileSync(path.join(OUT, 'client/hello.css'), 'utf8')
    expect(css.startsWith('@layer properties,theme,base,components,modules-base,utilities,modules;')).toBe(true)
  })

  it("the core's own build names its layers in that same order", async () => {
    const { compile } = await import('@tailwindcss/node')
    const base = path.join(REPO, 'src/routes')
    const core = await compile(readFileSync(path.join(base, 'layout.css'), 'utf8'), {
      base,
      onDependency: () => {},
    })
    const statements = core.build([]).match(/@layer [a-z, -]+;/g) ?? []
    const order = statements.flatMap((s) =>
      s
        .slice(7, -1)
        .split(',')
        .map((n) => n.trim()),
    )
    // Layer order is fixed at first naming: later repeats don't move a layer.
    expect([...new Set(order)]).toEqual(['properties', 'theme', 'base', 'components', 'modules-base', 'utilities', 'modules'])
  })

  it('builds every client entry self-contained: no shared chunk, so no shim state is shared between two islands', () => {
    const clients = [
      ...mod.routes.filter((r) => r.page).map((r) => r.page!.client),
      ...(mod.embeds ?? []).map((e) => e.client),
    ]
    expect(clients.length).toBeGreaterThan(1)
    expect(existsSync(path.join(OUT, 'client/chunks'))).toBe(false)
    for (const client of clients) {
      const entry = readFileSync(path.join(OUT, 'client', client), 'utf8')
      // Neither a static nor a dynamic import of another file: its own runtime and shims.
      expect(entry).not.toMatch(/\bimport\s*(\(|[\w{*][^;]*?\bfrom\b|["'])/)
      // Svelte and the island shim come from the instance of the kernel's kit it is given.
      expect(entry).toMatch(/^export async function createIsland\(/)
      expect(entry).not.toContain('is missing (no core page host)')
    }
  })

  it("points a bundled asset's URL at where /_modules serves it: under the version's client/ folder", () => {
    const presence = mod.routes.find((r) => r.pattern === '/m/hello/presence')!
    const entry = readFileSync(path.join(OUT, 'client', presence.page!.client), 'utf8')
    const url = /["'`](\/_modules\/hello\/0\.1\.0\/[^"'`]*wave[^"'`]*\.txt)["'`]/.exec(entry)?.[1]
    expect(url).toMatch(/^\/_modules\/hello\/0\.1\.0\/client\/assets\/wave-[\w-]+\.txt$/)
    expect(existsSync(path.join(OUT, url!.slice('/_modules/hello/0.1.0/'.length)))).toBe(true)
  })

  it('§13: a page load returns shell flags; the guard page renders with the inert server navigation', async () => {
    const call = mod.routes.find((r) => r.pattern === '/m/hello/call')!
    expect(await call.page!.load!({ params: {} })).toEqual({
      shell: { callTab: true },
      room: 'hello room',
    })
    const guard = mod.routes.find((r) => r.pattern === '/m/hello/guard')!
    expect(guard.page!.render(props({ route: '/m/hello/guard' })).html).toContain('blocked 0')
  })

  it('§13: bridged specifiers: the island entry reads the core service, the server render an empty keeper', () => {
    const presence = mod.routes.find((r) => r.pattern === '/m/hello/presence')!
    const client = readFileSync(path.join(OUT, 'client', presence.page!.client), 'utf8')
    // The bridge is the kernel's: the entry asks its kit for it, and the kit reads the core service.
    expect(client).toContain('$lib/presence/focus.svelte')
    expect(readFileSync(path.join(DIST, '_ui-kit/client.js'), 'utf8')).toContain('presence.focus')
    // The core keeper's context getter never reaches the island (it would throw outside the core tree).
    expect(client).not.toContain('getPresenceFocus() works only under the nucleus layout')
    expect(presence.page!.render(props({ route: '/m/hello/presence' })).html).toContain('focus: none')
  })

  it('§11: lists the port and the embed in module.json; the embed loads, acts and renders', async () => {
    const meta = officialModuleJson.parse(
      JSON.parse(readFileSync(path.join(OUT, 'module.json'), 'utf8')),
    )
    expect(meta.ports).toEqual(['hello.greeter'])
    expect(meta.embeds).toEqual(['card'])
    expect(Object.keys((await mod.ports!({})) as object)).toEqual(['hello.greeter'])
    const [card] = mod.embeds!
    expect(card.name).toBe('card')
    expect(card.client).toBe('embed-card.js')
    expect(readFileSync(path.join(OUT, 'client', card.client), 'utf8')).toMatch(/return \{ "hydrate": /)
    const before = (await card.load!({ params: {}, url: new URL('https://x/host') })) as {
      greeted: number
      hostPath: string
    }
    expect(before.hostPath).toBe('/host')
    const post = new Request('http://x/_embed/hello/card?/greet', {
      method: 'POST',
      body: new URLSearchParams({ name: 'Ada' }),
    })
    expect(await card.actions!.greet({ params: {}, request: post })).toEqual({
      greeting: 'Hello, Ada!',
    })
    expect(
      ((await card.load!({ params: {}, url: new URL('https://x/host') })) as { greeted: number })
        .greeted,
    ).toBe(before.greeted + 1)
    const { html } = card.render(
      props({ data: { greeted: 3, hostPath: '/host' }, layoutData: [], form: { greeting: 'Hi!' } }),
    )
    expect(html).toContain('Hello card')
    expect(html).toContain('Greeted 3')
    expect(html).toContain('Hi!')
  })

  it('refuses to load without the host surface', async () => {
    delete (globalThis as Record<symbol, unknown>)[HOST_SURFACE_GLOBAL]
    const url = `${pathToFileURL(path.join(OUT, 'server.mjs')).href}?no-surface`
    await expect(import(/* @vite-ignore */ url)).rejects.toThrow(/host surface is not set/)
  })
})

describe('the UI kit comes from the kernel', () => {
  const work = path.join(REPO, 'node_modules/.cache/module-build-spec', `kit-${process.pid}`)
  const src = path.join(work, 'kitted')
  const dist = path.join(work, 'dist')
  const out = path.join(dist, 'kitted/0.1.0')
  const g = globalThis as Record<symbol, unknown>
  const build = (design?: unknown) => {
    mkdirSync(path.join(src, 'routes/m/kitted'), { recursive: true })
    writeFileSync(
      path.join(src, 'release.json'),
      JSON.stringify({ id: 'kitted', version: '0.1.0', coreApi: '^1.0.0', mounts: [{ prefix: '/m/kitted', kind: 'page' }], design }),
    )
    writeFileSync(
      path.join(src, 'official.ts'),
      "export default { manifest: { id: 'kitted', name: 'Kitted', version: '0.1.0', description: 'x', tools: [], permissions: { roles: ['owner'] } }, tools: () => [] }\n",
    )
    writeFileSync(
      path.join(src, 'routes/m/kitted/+page.svelte'),
      "<script lang=\"ts\">\n  import { Badge } from 'eigen-sdk/official/ui'\n</script>\n\n<svelte:head><title>Kitted</title></svelte:head>\n<svelte:window onkeydown={() => {}} />\n<Badge>New</Badge>\n",
    )
    execFileSync('node', [path.join(REPO, 'scripts/module-build/build.mjs'), src, '--out', dist], { cwd: REPO, stdio: 'pipe' })
  }
  const page = async (kit: UiKit, tag: string) => {
    g[UI_KIT_GLOBAL] = kit
    const url = `${pathToFileURL(path.join(out, 'server.mjs')).href}?${tag}`
    const def = (await import(/* @vite-ignore */ url)).default as OfficialModuleDefinition
    return def.routes[0]!.page!.render(props({ layoutData: [], route: '/m/kitted' })).html
  }
  beforeAll(() => build({ tokens: { '--button-radius': '2px' }, dark: { '--primary': '#ff0000' } }), 60_000)
  afterAll(() => {
    g[UI_KIT_GLOBAL] = uiKit
    rmSync(work, { recursive: true, force: true })
  })

  it('a kit component changed in the kernel changes in a module built before, with no rebuild', async () => {
    expect(await page(uiKit, 'today')).toContain('data-slot="badge"')
    const ui = uiKit['eigen-sdk/official/ui']!
    const tomorrow = {
      ...uiKit,
      'eigen-sdk/official/ui': { ...ui, Badge: (r: { push: (html: string) => void }) => r.push('<b>tomorrow</b>') },
    }
    expect(await page(tomorrow, 'tomorrow')).toContain('<b>tomorrow</b>')
  })

  it('takes window and document from the page: Svelte fills its own only at the first mount, after the bundle was read', () => {
    const client = readFileSync(path.join(out, 'client/pages.js'), 'utf8')
    expect(client).toContain('globalThis.window')
    expect(client).toContain('globalThis.document')
    expect(client).not.toMatch(/\(\s*[`"'](window|document)[`"']\s*\)/)
  })

  it('records what it takes, and is refused only by a kit that lacks it or runs an unlisted Svelte', () => {
    const { uiKit: needs } = officialModuleJson.parse(JSON.parse(readFileSync(path.join(out, 'module.json'), 'utf8')))
    const kit = uiKitDescription.parse(JSON.parse(readFileSync(path.join(DIST, '_ui-kit/kit.json'), 'utf8')))
    expect(needs!.client['eigen-sdk/official/ui']).toEqual(['Badge'])
    expect(uiKitProblem(needs!, kit)).toBeNull()
    const without = { ...kit, client: { ...kit.client, 'eigen-sdk/official/ui': ['Button'] } }
    expect(uiKitProblem(needs!, without)).toContain('eigen-sdk/official/ui › Badge (client)')
    expect(uiKitProblem(needs!, { ...kit, svelte: '9.0.0' })).toContain('this core runs 9.0.0')
    expect(uiKitProblem(needs!, { ...kit, svelte: '9.0.0' }, [needs!.svelte])).toBeNull()
  })

  it('release.json design: its own token values on its own pages and popovers only', () => {
    const css = readFileSync(path.join(out, 'client/kitted.css'), 'utf8')
    expect(css).toContain('[data-island="kitted"],[data-island-portal="kitted"]{--button-radius:2px;}')
    expect(css).toContain('.dark [data-island="kitted"],.dark [data-island-portal="kitted"]{--primary:#ff0000;}')
    expect(() => build({ tokens: { '--no-such-token': '1px' } })).toThrow(/--no-such-token/)
  }, 60_000)
})

describe('module build: Svelte component packages are bundled', () => {
  // A module page that renders a lucide icon and the core's module icon (module-icon hands out
  // lucide components), as brand's pages do (hikaru90/ee-mod-brand builds in its own repo now): written
  // here, outside modules/ (inside the checkout: a module outside it needs a vendored SDK), and built
  // like any official module.
  const work = path.join(REPO, 'node_modules/.cache/module-build-spec', `icons-${process.pid}`)
  const src = path.join(work, 'icons')
  const dist = path.join(work, 'dist')
  afterAll(() => rmSync(work, { recursive: true, force: true }))

  it('bundles @lucide/svelte and the module-icon helper (never a host read or an external import)', () => {
    mkdirSync(path.join(src, 'routes/m/icons'), { recursive: true })
    writeFileSync(
      path.join(src, 'release.json'),
      JSON.stringify({ id: 'icons', version: '0.1.0', coreApi: '^1.0.0', mounts: [{ prefix: '/m/icons', kind: 'page' }] }),
    )
    writeFileSync(
      path.join(src, 'official.ts'),
      [
        "import type { ModuleManifest } from '$lib/kernel/modules'",
        "const manifest: ModuleManifest = { id: 'icons', name: 'Icons', version: '0.1.0', description: 'Build spec module.', tools: [], permissions: { roles: ['owner', 'admin', 'member'] } }",
        'export default { manifest, tools: () => [] }',
        '',
      ].join('\n'),
    )
    writeFileSync(
      path.join(src, 'routes/m/icons/+page.svelte'),
      [
        '<script lang="ts">',
        "  import Palette from '@lucide/svelte/icons/palette'",
        "  import { iconFor } from '$lib/shell/module-icon'",
        "  const Icon = iconFor('brand')",
        '</script>',
        '',
        '<Palette class="size-4" />',
        '<Icon class="size-4" />',
        '',
      ].join('\n'),
    )
    execFileSync('node', [path.join(REPO, 'scripts/module-build/build.mjs'), src, '--out', dist], { cwd: REPO, stdio: 'pipe' })
    const server = readFileSync(path.join(dist, 'icons/0.1.0/server.mjs'), 'utf8')
    expect(server).not.toContain('"$lib/shell/module-icon"')
    expect(server).not.toMatch(/(?:from|import)\s*["']@lucide\/svelte/)
    expect(server).toContain('lucide')
  }, 120_000)
})
