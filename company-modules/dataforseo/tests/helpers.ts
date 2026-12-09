import type { Fetch } from '../src/api.ts'
import type { Json, ModuleDataApi } from '../vendor/eigen-sdk/module-runtime.ts'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { moduleError } from '../vendor/eigen-sdk/module-runtime.ts'

/**
 * Test helpers. The fixtures are DataForSEO's own example responses from docs.dataforseo.com
 * (fixtures/README.md); the fake API answers each path with its fixture and records the requests.
 * No request leaves the process.
 */

export const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8')) as Record<string, unknown>

export type Sent = { url: string; method: string; headers: Record<string, string>; body: unknown }

type Route = (body: unknown, sent: Sent) => unknown

export const ENV = { DATAFORSEO_LOGIN: 'login@example.com', DATAFORSEO_PASSWORD: 'test-password' }

/** A fetch that answers `routes[path]` (exact path, or a prefix ending in "/"), else fails the test. */
export function fakeApi(routes: Record<string, Route>): { fetch: Fetch; sent: Sent[] } {
  const sent: Sent[] = []
  const fetch: Fetch = async (url, init) => {
    const u = new URL(url)
    const body = init.body === undefined ? undefined : JSON.parse(init.body)
    const s: Sent = { url, method: init.method, headers: init.headers, body }
    sent.push(s)
    if (u.host !== 'api.dataforseo.com' || u.protocol !== 'https:') throw new Error(`the fake API got a request for ${url}`)
    const route = routes[u.pathname] ?? Object.entries(routes).find(([p]) => p.endsWith('/') && u.pathname.startsWith(p))?.[1]
    if (!route) throw new Error(`the fake API has no route for ${init.method} ${u.pathname}`)
    const answer = route(body, s)
    return { status: 200, text: async () => (typeof answer === 'string' ? answer : JSON.stringify(answer)) }
  }
  return { fetch, sent }
}

/**
 * task_post as DataForSEO answers it: the fixture's envelope, one task per posted task, each
 * task's `data` holding the parameters posted (docs: "contains the same parameters that you
 * specified in the POST request"), ids made from the posted body so they are stable.
 */
export function taskPostAnswer(body: unknown): unknown {
  const env = fixture('serp_google_organic_task_post') as { tasks: Record<string, unknown>[] } & Record<string, unknown>
  const posted = body as Record<string, unknown>[]
  const template = env.tasks[0]!
  const tasks = posted.map((p) => ({
    ...template,
    id: taskId(JSON.stringify(p)),
    data: { ...(template.data as object), ...p },
  }))
  return { ...env, tasks_count: tasks.length, tasks }
}

/** A DataForSEO-shaped task id (8-4-4-4-12 hex) derived from `seed`. */
export function taskId(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

/** tasks_ready from the fixture, listing exactly `ids`. */
export function tasksReadyAnswer(ids: string[]): unknown {
  const env = fixture('serp_google_organic_tasks_ready') as { tasks: Record<string, unknown>[] } & Record<string, unknown>
  const task = env.tasks[0]!
  const template = (task.result as Record<string, unknown>[])[0]!
  return {
    ...env,
    tasks: [{ ...task, result_count: ids.length, result: ids.map((id) => ({ ...template, id, endpoint_regular: `/v3/serp/google/organic/task_get/regular/${id}` })) }],
  }
}

/** A data.* API over a plain map (the test kernel's `data`), for the module's background work. */
export function mapData(map: Map<string, Json>): ModuleDataApi {
  return {
    async get(path) {
      if (!map.has(path)) throw moduleError('data_not_found', `no data file ${path}`, { path })
      return { content: structuredClone(map.get(path)!), etag: 'e' }
    },
    async put(path, content) {
      map.set(path, structuredClone(content))
      return { etag: 'e' }
    },
    async list(prefix) {
      return { items: [...map.keys()].filter((p) => prefix === undefined || p.startsWith(prefix)).map((path) => ({ path, etag: 'e', size: 0 })), cursor: null }
    },
    async delete(path) {
      map.delete(path)
    },
  }
}

/** A clock the test moves. */
export function clock(iso: string): { now: () => Date; set(iso: string): void } {
  let t = new Date(iso)
  return { now: () => new Date(t), set: (v) => (t = new Date(v)) }
}
