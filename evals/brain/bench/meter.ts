import type { AddressInfo } from 'node:net'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { worstCaseUsd } from './prices'

/**
 * The spending meter: a small proxy every model call of a run goes through (the attempts' app has it as
 * its eigenInference address). One per run, in the runner's process, so the limit holds across attempts
 * that run at the same time:
 *
 * - before a call it holds back the most that call can cost; if that would pass the limit, the call is
 *   refused (402) and the run is marked `stopped`;
 * - after the call it books what the provider reported (`usage.cost`, else the `x-opper-cost` header).
 *   A successful call without a reported cost, or one that broke off, is booked at the held-back amount
 *   and counted in `unreported`: never at zero.
 *
 * The attempts identify themselves with a token in place of the key; the real key is added here only.
 */
export type Meter = {
  origin: string
  /** Hands out the token an attempt sends instead of a key. */
  issue(token: string): void
  usdOf(token: string): number
  totalUsd(): number
  stopped(): boolean
  unreported(): number
  close(): Promise<void>
}

export type MeterOptions = {
  /** Origin of the provider (or of the mock gateway). */
  upstreamOrigin: string
  apiKey: string
  /** Null: no limit (mock mode only; the runner refuses a real run without one). */
  limitUsd: number | null
  /** The mock gateway reports no cost for most calls: nothing is booked for them. */
  mock: boolean
}

const reported = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null
}

/** The cost a response reports: JSON or an event stream's last frame that names one, else the header. */
export function costOf(text: string, contentType: string, header: string | null): number | null {
  const bodies = contentType.includes('text/event-stream')
    ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter((l) => l !== '[DONE]').reverse()
    : [text]
  for (const body of bodies) {
    try {
      const cost = reported((JSON.parse(body) as { usage?: { cost?: unknown } | null } | null)?.usage?.cost)
      if (cost !== null) return cost
    } catch {
      // Not JSON (an error page): the header decides.
    }
  }
  return reported(header)
}

export async function startMeter(opts: MeterOptions): Promise<Meter> {
  const booked = new Map<string, number>()
  let held = 0
  let stopped = false
  let unreported = 0
  const total = () => [...booked.values()].reduce((a, b) => a + b, 0)

  const refuse = (res: ServerResponse, status: number, message: string) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message } }))
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '')
    if (!booked.has(token)) return refuse(res, 401, 'spending meter: unknown attempt')
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const raw = Buffer.concat(chunks)

    let hold = 0
    if (req.method === 'POST' && !opts.mock) {
      let body: { model?: unknown; max_tokens?: unknown; max_completion_tokens?: unknown }
      try {
        body = JSON.parse(raw.toString('utf8')) as typeof body
      } catch {
        return refuse(res, 400, 'spending meter: the request is not JSON, so its cost cannot be bounded')
      }
      const max = body.max_completion_tokens ?? body.max_tokens
      const worst = worstCaseUsd(String(body.model), raw.byteLength, typeof max === 'number' ? max : null)
      if (worst === null) return refuse(res, 400, `spending meter: no price is listed for ${String(body.model)} (evals/brain/bench/prices.ts)`)
      hold = worst
    }
    if (opts.limitUsd !== null && (stopped || total() + held + hold > opts.limitUsd)) {
      stopped = true
      return refuse(res, 402, 'spending meter: the limit of this run is reached')
    }
    held += hold
    // Until the provider says otherwise the call has cost what was held back.
    let cost = hold
    try {
      const upstream = await fetch(`${opts.upstreamOrigin}${req.url ?? ''}`, {
        method: req.method ?? 'GET',
        headers: {
          ...(req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {}),
          ...(req.headers.accept ? { accept: req.headers.accept } : {}),
          authorization: `Bearer ${opts.apiKey}`,
        },
        ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body: raw }),
      })
      const text = await upstream.text()
      const contentType = upstream.headers.get('content-type') ?? 'application/json'
      const header = upstream.headers.get('x-opper-cost')
      const said = costOf(text, contentType, header)
      if (said !== null) cost = said
      else if (!upstream.ok || req.method !== 'POST' || opts.mock) cost = 0
      else unreported += 1
      res.writeHead(upstream.status, { 'content-type': contentType, ...(header ? { 'x-opper-cost': header } : {}) })
      res.end(text)
    } catch (err) {
      if (!opts.mock) unreported += 1
      refuse(res, 502, `spending meter: the provider did not answer (${err instanceof Error ? err.message : String(err)})`)
    } finally {
      held -= hold
      booked.set(token, booked.get(token)! + cost)
    }
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => {
      if (!res.headersSent) refuse(res, 500, `spending meter failed: ${err instanceof Error ? err.message : String(err)}`)
      else res.destroy()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    issue: (token) => void booked.set(token, 0),
    usdOf: (token) => booked.get(token) ?? 0,
    totalUsd: total,
    stopped: () => stopped,
    unreported: () => unreported,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
