/**
 * The DataForSEO v3 API (https://docs.dataforseo.com/v3/), on the company's own account: HTTP
 * Basic auth from the module secrets DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD. Every answer is
 * the v3 envelope `{status_code, status_message, cost, tasks: [{id, status_code, …, result}]}`;
 * anything but status_code 20000 (or a task code the caller expects, like 20100 "Task Created."
 * for task_post) is an explicit error.
 *
 * Node 22 type stripping: erasable TypeScript only.
 */

export const API_HOST = 'api.dataforseo.com'
export const API_BASE = `https://${API_HOST}`
export const OK = 20000
export const TASK_CREATED = 20100

/** The parts of `fetch` the client uses, so tests inject one. */
export type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; text(): Promise<string> }>

export type Task = {
  id: string
  status_code: number
  status_message: string
  cost: number
  data: Record<string, unknown> | null
  result: unknown[] | null
}

export type Envelope = {
  status_code: number
  status_message: string
  cost: number
  tasks: Task[]
}

export class DataForSeoError extends Error {
  readonly endpoint: string
  readonly statusCode: number | null
  /** The envelope DataForSEO sent, when there was one (its cost is still recorded). */
  readonly envelope: Envelope | null
  constructor(endpoint: string, message: string, statusCode: number | null, envelope: Envelope | null) {
    super(`DataForSEO ${endpoint}: ${message}`)
    this.name = 'DataForSeoError'
    this.endpoint = endpoint
    this.statusCode = statusCode
    this.envelope = envelope
  }
}

export const LOGIN_ENV = 'DATAFORSEO_LOGIN'
export const PASSWORD_ENV = 'DATAFORSEO_PASSWORD'

export type Credentials = { login: string; password: string }

/** The two secrets an admin set; loud when one is missing. */
export function credentialsFrom(env: Record<string, string | undefined>): Credentials {
  const login = env[LOGIN_ENV]?.trim()
  const password = env[PASSWORD_ENV]?.trim()
  const missing = [login ? null : LOGIN_ENV, password ? null : PASSWORD_ENV].filter((n) => n !== null)
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(' and ')} not set: an admin sets the DataForSEO API login and password (app.dataforseo.com → API Access) in the module's secrets`,
    )
  }
  return { login: login!, password: password! }
}

export type Request = { method: 'GET' | 'POST'; path: string; body?: unknown }

function isEnvelope(v: unknown): v is Envelope {
  if (v === null || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  return typeof e.status_code === 'number' && typeof e.status_message === 'string' && typeof e.cost === 'number'
}

export type Client = { send(endpoint: string, req: Request): Promise<Envelope> }

/** Sends one request; returns the envelope only when its status_code is 20000. */
export function dataForSeoClient(credentials: () => Credentials, fetchImpl: Fetch): Client {
  return {
    async send(endpoint, req) {
      if (!req.path.startsWith('/v3/')) throw new Error(`DataForSEO ${endpoint}: path ${req.path} is not a v3 path`)
      const { login, password } = credentials()
      const headers: Record<string, string> = {
        Authorization: `Basic ${Buffer.from(`${login}:${password}`, 'utf8').toString('base64')}`,
      }
      const init: { method: string; headers: Record<string, string>; body?: string } = { method: req.method, headers }
      if (req.body !== undefined) {
        headers['Content-Type'] = 'application/json'
        init.body = JSON.stringify(req.body)
      }
      const res = await fetchImpl(`${API_BASE}${req.path}`, init)
      const text = await res.text()
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new DataForSeoError(endpoint, `HTTP ${res.status} with an answer that is not JSON`, null, null)
      }
      if (!isEnvelope(parsed)) {
        throw new DataForSeoError(endpoint, `HTTP ${res.status} with an answer that is not a v3 envelope`, null, null)
      }
      if (parsed.status_code !== OK) {
        throw new DataForSeoError(endpoint, `status ${parsed.status_code} ${parsed.status_message}`, parsed.status_code, parsed)
      }
      if (!Array.isArray(parsed.tasks)) {
        throw new DataForSeoError(endpoint, 'the answer has no tasks array', parsed.status_code, parsed)
      }
      return parsed
    },
  }
}

/** Every task must have one of `ok` codes; otherwise an error naming each failed task. */
export function checkTasks(endpoint: string, envelope: Envelope, ok: readonly number[]): void {
  const bad = envelope.tasks.filter((t) => !ok.includes(t.status_code))
  if (bad.length > 0) {
    const what = bad.map((t) => `${t.status_code} ${t.status_message}`).join('; ')
    throw new DataForSeoError(endpoint, `${bad.length} of ${envelope.tasks.length} tasks failed: ${what}`, bad[0]!.status_code, envelope)
  }
}
