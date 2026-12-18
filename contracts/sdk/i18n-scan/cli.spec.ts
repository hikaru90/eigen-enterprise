import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanModule } from './cli.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function moduleDir(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'i18n-scan-'))
  dirs.push(root)
  writeFileSync(path.join(root, 'release.json'), '{}')
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), body)
  }
  return root
}

describe('check:i18n (a module repo, coreApi 1.12.0)', () => {
  it("finds hard-coded text in the module's Svelte and UI .ts, never in vendor/, specs or server code", () => {
    const root = moduleDir({
      'components/Panel.svelte': `<script>import { rows } from '../view'</script>\n<p>Hello there</p>\n<p>{m.ok()}</p>`,
      'view.ts': `export const rows = [{ label: 'Overview' }]`,
      'routes/x/+page.server.ts': `export const meta = { title: 'Domains' }`,
      'server/notes.ts': `export const x = { label: 'server only' }`,
      'vendor/eigen-sdk/x.svelte': `<p>Vendored text</p>`,
      'components/Panel-harness.svelte': `<p>Harness text</p>`,
    })
    expect(scanModule(root).map((h) => `${h.file}:${h.kind}:${h.text}`)).toEqual([
      'components/Panel.svelte:text:Hello there',
      'routes/x/+page.server.ts:property:Domains',
      'view.ts:property:Overview',
    ])
  })

  it("takes the module's own untranslatable entries, each with a reason, and refuses one without", () => {
    const root = moduleDir({ 'components/A.svelte': '<p>DNSSEC</p>' })
    expect(scanModule(root)).toHaveLength(1)
    writeFileSync(path.join(root, 'i18n-untranslatable.json'), JSON.stringify([{ text: 'DNSSEC', reason: 'protocol name' }]))
    expect(scanModule(root)).toEqual([])
    writeFileSync(path.join(root, 'i18n-untranslatable.json'), JSON.stringify([{ text: 'DNSSEC' }]))
    expect(() => scanModule(root)).toThrow(/reason/)
  })

  it('refuses a directory that is not a module', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'i18n-scan-'))
    dirs.push(root)
    expect(() => scanModule(root)).toThrow(/not a module/)
  })

  it('runs under plain node (type stripping) and exits 1 on a hit', () => {
    const root = moduleDir({ 'components/A.svelte': '<p>Hello</p>' })
    const cli = path.join(import.meta.dirname, 'cli.ts')
    let status = 0
    let out = ''
    try {
      execFileSync(process.execPath, [cli, root], { encoding: 'utf8', stdio: 'pipe' })
    } catch (err) {
      const e = err as { status: number; stdout: string }
      status = e.status
      out = e.stdout
    }
    expect(status).toBe(1)
    expect(out).toContain('components/A.svelte:1 [text] Hello')
    writeFileSync(path.join(root, 'components/A.svelte'), '<p>{m.hello()}</p>')
    expect(execFileSync(process.execPath, [cli, root], { encoding: 'utf8' })).toContain('no hard-coded person-visible text')
  })
})
