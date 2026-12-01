import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Phase-cohesion rule 7: every signed-in page renders inside the one shell
 * layout, i.e. lives in the `(nucleus)` route group. Only the pages below may
 * sit outside it — signed-out and public pages. Adding a page here needs a
 * reason in the comment next to it.
 */
const OUTSIDE_SHELL_ALLOWLIST = new Set([
  'login', // signed out: sign in
  'signup', // signed out: create the account
  'claim', // signed out: the installer's one-time owner claim
  'owner-link', // signed out: `ee owner-link`, the owner back in without passkey or email
  'invite', // signed out: accept an invite
  'join/[...path]', // public: a guest's personal call link (no account, no install — proposal 844bab56)
  'book/[...path]', // public: a member's booking page, guests pick a time (no account — Contribute 70ec4809)
  'welcome/profile', // signed in, full screen before the shell: the required profile step (P-5 profile gate)
  // public company website (/s index and /s/<slug> pages): Website, an official module, served by the page host
  's/[...path]',
  'mail/subscribe/[listId]', // public: sign up to a company mailing list (P-6)
  'mail/confirm/[token]', // public: double opt-in confirmation link from an email
  'mail/unsubscribe/[token]', // public: unsubscribe link from an email
])

/**
 * Official module pages served by a forwarder OUTSIDE the shell (on the allowlist above): public pages
 * that title themselves (the company's own site), not "<Page> · <Section> · eigenEnterprise".
 */
const MODULE_PAGES_OUTSIDE_SHELL = new Set([
  'modules/website/routes/s', // the public website index (forwarder s/[...path])
  'modules/website/routes/s/[slug]', // a public website page (forwarder s/[...path])
])

const routesDir = path.dirname(fileURLToPath(import.meta.url))
const SHELL_GROUP = '(nucleus)'

function pageRoutes(dir: string, rel = ''): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name)
    if (statSync(abs).isDirectory()) out.push(...pageRoutes(abs, rel ? `${rel}/${name}` : name))
    else if (name === '+page.svelte') out.push(rel)
  }
  return out
}

const routes = pageRoutes(routesDir)

describe('shell guard (phase-cohesion rule 7)', () => {
  it('finds the pages (the walk itself works)', () => {
    expect(routes).toContain(`${SHELL_GROUP}/settings`)
    expect(routes).toContain('login')
  })

  it('every page outside the shell group is on the signed-out/public allowlist', () => {
    const outside = routes.filter((r) => r.split('/')[0] !== SHELL_GROUP)
    expect(outside.filter((r) => !OUTSIDE_SHELL_ALLOWLIST.has(r))).toEqual([])
  })

  it('the allowlist names no page that is gone (keep it short and true)', () => {
    for (const r of OUTSIDE_SHELL_ALLOWLIST) expect(routes).toContain(r)
  })

  it('every shell page titles itself "<Page> · <Section> · eigenEnterprise" through docTitle', () => {
    const untitled = routes
      .filter((r) => r.split('/')[0] === SHELL_GROUP && !r.includes('[...missing'))
      .filter((r) => {
        const src = readFileSync(path.join(routesDir, r, '+page.svelte'), 'utf8')
        // A forwarder to an official module's pages (only <IslandHost>): the title is the module page's own, checked below.
        if (/^\s*<IslandHost\b/m.test(src) && !/<title>/.test(src) && r.endsWith('[...path]')) return false
        return !/<title>\{docTitle\(/.test(src)
      })
    expect(untitled).toEqual([])
  })

  it("every official module's page titles itself through docTitle too (plan/phase-module-releases.md §9)", () => {
    const modulesDir = path.join(routesDir, '..', '..', 'modules')
    const untitled: string[] = []
    for (const id of readdirSync(modulesDir)) {
      const moduleRoutes = path.join(modulesDir, id, 'routes')
      if (!existsSync(moduleRoutes)) continue
      for (const r of pageRoutes(moduleRoutes)) {
        const src = readFileSync(path.join(moduleRoutes, r, '+page.svelte'), 'utf8')
        const where = `modules/${id}/routes/${r}`
        if (MODULE_PAGES_OUTSIDE_SHELL.has(where)) continue
        if (!/<title>\{docTitle\(/.test(src)) untitled.push(where)
      }
    }
    expect(untitled).toEqual([])
  })
})
