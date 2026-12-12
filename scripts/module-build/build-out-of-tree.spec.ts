// A module repo (plan/phase-module-repos.md) builds from outside the core checkout, against its
// vendored SDK (vendor/eigen-sdk/, sdk-vendor.mjs), whose UI kit carries copies of core src/lib files
// with `$lib/x` rewritten to relative paths. The build must treat those copies exactly as the core's
// own files (the build reads the core's own sources behind them): a host-surface core file
// (island-public-env, which reads `$env/dynamic/public`) is a host read, never bundled (search-console
// 0.2.0's release failed on that), and an island bundles its shims.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { coreApiVersion, vendorSdk } from '../sdk-vendor.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const ID = 'ui-barrel'
const VERSION = '0.1.0'
let tmp: string
let mod: string
let out: string

const write = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), 'module-build-out-of-tree-'))
  mod = path.join(tmp, `ee-mod-${ID}`)
  out = path.join(tmp, 'dist')
  write(
    path.join(mod, 'release.json'),
    JSON.stringify({ id: ID, version: VERSION, coreApi: `^${coreApiVersion()}`, mounts: [{ prefix: `/m/${ID}`, kind: 'page' }] }),
  )
  write(
    path.join(mod, 'official.ts'),
    `export default { manifest: { id: '${ID}', name: 'UI barrel', version: '${VERSION}', description: 'x', tools: [], permissions: { roles: ['owner'] } }, tools: () => [] }\n`,
  )
  write(
    path.join(mod, `routes/m/${ID}/+page.svelte`),
    `<script lang="ts">\n  import { Button, PageFrame } from 'eigen-sdk/official/ui'\n</script>\n\n<PageFrame><Button>Hi</Button></PageFrame>\n`,
  )
  await vendorSdk({ source: path.join(REPO, 'contracts/sdk'), target: mod, coreApi: coreApiVersion(), commit: 'a'.repeat(40) })
  execFileSync('node', [path.join(REPO, 'scripts/module-build/build.mjs'), mod, '--out', out], { cwd: REPO, stdio: 'pipe' })
}, 180_000)

afterAll(() => rmSync(tmp, { recursive: true, force: true }))

describe('module build: a module repo outside the core that imports the SDK UI barrel', () => {
  const bundle = () => path.join(out, ID, VERSION)

  it('reads the vendored island-public-env from the host surface, like the core build does (never bundles $env/dynamic/public)', () => {
    const server = readFileSync(path.join(bundle(), 'server.mjs'), 'utf8')
    expect(server).toContain('"$lib/module-host/island-public-env"')
    expect(server).not.toContain('"$env/dynamic/public"')
    const json = JSON.parse(readFileSync(path.join(bundle(), 'module.json'), 'utf8'))
    expect(json.usesHostSurface).toBe(true)
    expect(json.hostSurface).toBeTruthy()
  })

  it('fails loud when a vendored core file is not this core checkout\'s (vendored from another commit)', () => {
    const manifestFile = path.join(mod, 'vendor/eigen-sdk/official/ui/core/manifest.json')
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
    manifest.files[0].sha256 = '0'.repeat(64)
    writeFileSync(manifestFile, JSON.stringify(manifest))
    let stderr = ''
    try {
      execFileSync('node', [path.join(REPO, 'scripts/module-build/build.mjs'), mod, '--out', path.join(tmp, 'stale')], { cwd: REPO, stdio: 'pipe' })
    } catch (err) {
      stderr = String((err as { stderr?: Buffer }).stderr)
    }
    expect(stderr).toMatch(/vendored core files differ from this core checkout/)
  }, 60_000)

  it('builds the island with the public env shim', () => {
    const client = readdirSync(path.join(bundle(), 'client')).filter((f) => f.endsWith('.js'))
    expect(client.length).toBeGreaterThan(0)
    for (const f of client) expect(readFileSync(path.join(bundle(), 'client', f), 'utf8')).not.toContain('$env/dynamic/public')
  })
})
