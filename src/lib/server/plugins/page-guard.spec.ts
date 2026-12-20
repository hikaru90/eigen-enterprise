import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { routeOwner } from '$lib/plugins/routes'
import { refuseSwitchedOffPage } from './page-guard'

/**
 * The switched-off page inside the shell (owner, 2026-12-20): the (nucleus) layout no longer
 * refuses a switched-off plugin's page, so each plugin page refuses it itself, in its first
 * load, before any of its code or data runs. This spec holds that for every page route a plugin
 * owns: some server load on its way down from (nucleus) is the official modules' page host or
 * calls refuseSwitchedOffPage.
 */

describe('refuseSwitchedOffPage', () => {
  it('passes a page whose plugin is on (no pluginOff)', () => {
    expect(() => refuseSwitchedOffPage({} as App.Locals)).not.toThrow()
  })

  it('throws the 404 that (nucleus)/+error.svelte shows as the switched-off page', () => {
    const pluginOff = { id: 'drive', name: 'Drive', canManage: false }
    expect(() => refuseSwitchedOffPage({ pluginOff } as App.Locals)).toThrow(
      expect.objectContaining({ status: 404, body: { message: 'Drive is switched off', pluginOff } }),
    )
  })
})

const NUCLEUS = fileURLToPath(new URL('../../../routes/(nucleus)', import.meta.url))
const PAGE = /^\+page(\.server)?\.(ts|svelte)$/
const LOADS = ['+layout.server.ts', '+page.server.ts']
const GUARDED = [/refuseSwitchedOffPage\(/, /from '\$lib\/module-host\/page'/]

/** Page route directories under (nucleus), as segment lists relative to it. */
function pageDirs(dir: string, rel: string[] = []): string[][] {
  const entries = readdirSync(dir, { withFileTypes: true })
  const out: string[][] = entries.some((e) => e.isFile() && PAGE.test(e.name)) ? [rel] : []
  for (const e of entries) if (e.isDirectory()) out.push(...pageDirs(join(dir, e.name), [...rel, e.name]))
  return out
}

const samplePath = (dir: string[]) =>
  `/${dir
    .filter((s) => !/^\(.+\)$/.test(s))
    .map((s) => (/^\[.+\]$/.test(s) ? 'sample-id' : s))
    .join('/')}`.replace(/\/$/, '') || '/'

/** Whether a server load in the dir or one of its parents (below (nucleus)) refuses a switched-off page. */
function guarded(dir: string[]): boolean {
  for (let depth = dir.length; depth >= 0; depth--) {
    const at = join(NUCLEUS, ...dir.slice(0, depth))
    for (const file of LOADS) {
      const path = join(at, file)
      if (existsSync(path) && GUARDED.some((re) => re.test(readFileSync(path, 'utf8')))) return true
    }
  }
  return false
}

describe('every plugin page refuses a switched-off plugin itself', () => {
  const pluginPages = pageDirs(NUCLEUS).filter((dir) => {
    const owner = routeOwner(samplePath(dir))
    return owner?.owner === 'plugin' && owner.surface === 'page'
  })

  it('sees the plugin pages (sanity: Messages, Drive, Email, Memory, the Assistant)', () => {
    const paths = pluginPages.map(samplePath)
    for (const p of ['/messages/sample-id', '/drive/sample-id', '/m/email', '/m/memory/overview', '/assistant']) expect(paths).toContain(p)
  })

  it.each(pluginPages.map((dir) => [samplePath(dir), dir] as const))('%s', (_path, dir) => {
    expect(guarded(dir)).toBe(true)
  })
})
