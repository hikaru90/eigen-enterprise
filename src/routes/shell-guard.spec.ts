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
  'join/[token]', // public: a guest's personal call link (no account, no install — proposal 844bab56)
  'welcome/profile', // signed in, full screen before the shell: the required profile step (P-5 profile gate)
  's', // public company website index (while /s exists)
  's/[slug]', // public company website page
  'mail/subscribe/[listId]', // public: sign up to a company mailing list (P-6)
  'mail/confirm/[token]', // public: double opt-in confirmation link from an email
  'mail/unsubscribe/[token]', // public: unsubscribe link from an email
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
const TITLED = /<title>\{docTitle\(/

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
        const dir = path.join(routesDir, r)
        const src = readFileSync(path.join(dir, '+page.svelte'), 'utf8')
        // An official module's page (plan/phase-module-releases.md): the island (IslandHost) is the
        // module's own page, which titles itself (checked below); what the page renders besides
        // comes from its own folder's components (./x.svelte), which must title themselves.
        if (/<IslandHost\b/.test(src)) {
          const local = [...src.matchAll(/from '\.\/([^']+\.svelte)'/g)].map((m) => m[1])
          return local.some((f) => !TITLED.test(readFileSync(path.join(dir, f), 'utf8')))
        }
        return !TITLED.test(src)
      })
    expect(untitled).toEqual([])
  })

  it('every official module page titles itself through docTitle (they render inside the shell)', () => {
    const modulesDir = path.join(routesDir, '..', '..', 'modules')
    const pages = readdirSync(modulesDir)
      .filter(
        (id) =>
          existsSync(path.join(modulesDir, id, 'release.json')) &&
          existsSync(path.join(modulesDir, id, 'routes')),
      )
      .flatMap((id) =>
        pageRoutes(path.join(modulesDir, id, 'routes')).map((r) =>
          path.join(modulesDir, id, 'routes', r),
        ),
      )
    expect(pages.length).toBeGreaterThan(0)
    expect(
      pages.filter((dir) => !TITLED.test(readFileSync(path.join(dir, '+page.svelte'), 'utf8'))),
    ).toEqual([])
  })
})
