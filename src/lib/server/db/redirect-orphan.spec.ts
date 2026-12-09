import { describe, expect, it, vi } from 'vitest'

/**
 * Regression (round 6 X3b, cerberus: GET /m/email and /m/memory journaled 500s "getDb() was called
 * outside an active request"). Runs the real request wrapper (withRequestDb, the one
 * hooks.server.ts puts around every request; it reserves its connection lazily, so no database is
 * reached here) around the shape of SvelteKit's `render_data` (kit 2.58,
 * runtime/server/data/index.js): every server load of the page starts at once, the response waits
 * on Promise.all, so the first load to throw a redirect answers the request while the others still
 * run. A layout load that reads the DB after that point is orphaned.
 */
vi.mock('$lib/server/env/private-env', () => ({
  env: { DATABASE_URL: 'postgres://nobody@127.0.0.1:1/never' },
}))

const { withRequestDb, getDb } = await import('./index')
const { redirect, isRedirect } = await import('@sveltejs/kit')
const { handleRouteRedirects } = await import('$lib/server/route-redirects')

type Leaf = (event: { parent: () => Promise<unknown> }) => Promise<unknown>

/** A (nucleus)-style layout load: the root layout's DB read comes after some awaited work. */
function layoutLoad(seen: { db: 'ok' | Error | null }) {
  return async () => {
    await new Promise((r) => setTimeout(r, 20))
    try {
      getDb()
      seen.db = 'ok'
    } catch (e) {
      seen.db = e as Error
    }
    return {}
  }
}

/** render_data's shape: all loads at once, parent() is the layout's promise, Promise.all answers. */
async function dataRequest(leaf: Leaf, seen: { db: 'ok' | Error | null }) {
  let layout: Promise<unknown> = Promise.resolve()
  const response = withRequestDb('u1', async () => {
    layout = layoutLoad(seen)()
    const page = leaf({ parent: () => layout })
    try {
      await Promise.all([layout, page])
      return 'data'
    } catch (e) {
      if (isRedirect(e)) return `redirect ${e.location}`
      throw e
    }
  })
  const answer = await response
  await layout.catch(() => undefined)
  return answer
}

describe('a redirecting server load and the request DB', () => {
  it('without awaiting parent(): the request ends first and the layout load hits getDb() outside it (the bug)', async () => {
    const seen = { db: null as 'ok' | Error | null }
    const answer = await dataRequest(async () => redirect(307, '/m/memory/tasks'), seen)
    expect(answer).toBe('redirect /m/memory/tasks')
    expect(seen.db).toBeInstanceOf(Error)
    expect((seen.db as Error).message).toMatch(/outside an active request/)
  })

  it('a guard redirect that awaits parent() first: the layout load reads the DB inside the request', async () => {
    const seen = { db: null as 'ok' | Error | null }
    const answer = await dataRequest(async ({ parent }) => {
      await parent()
      redirect(303, '/m/email/inbox')
    }, seen)
    expect(answer).toBe('redirect /m/email/inbox')
    expect(seen.db).toBe('ok')
  })

  it('a pure redirect is answered in handle: no load runs at all, so none can be orphaned', async () => {
    const resolve = vi.fn(() => new Response('page'))
    const event = {
      url: new URL('https://os.test/m/memory'),
      request: new Request('https://os.test/m/memory'),
    }
    const thrown = await withRequestDb('u1', async () => {
      try {
        await handleRouteRedirects({ event, resolve } as never)
      } catch (e) {
        return e
      }
      return null
    })
    expect(isRedirect(thrown)).toBe(true)
    expect(thrown).toMatchObject({ status: 307, location: '/m/memory/projects' })
    expect(resolve).not.toHaveBeenCalled()
  })
})
