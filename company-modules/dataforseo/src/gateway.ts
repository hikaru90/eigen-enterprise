import type { Settings } from './settings.ts'
import { createHash } from 'node:crypto'
import { moduleError } from '../vendor/eigen-sdk/module-runtime.ts'
import { checkTasks, DataForSeoError, OK, type Client, type Envelope, type Request } from './api.ts'
import { monthStart, type Store } from './store.ts'

/**
 * Every DataForSEO request goes through here:
 *   1. the response cache: a request with a `period` (the day, month or week it is for) is
 *      hashed with it; when `raw` holds that hash, the kept answer is used and nothing is paid;
 *   2. the spending guard: nothing is sent while no monthly limit is set; a paid request is
 *      refused once this month's recorded spend reached the limit;
 *   3. the request, and its `cost` recorded in `spend` (an error answer's cost too), its answer
 *      in `raw` when every task succeeded.
 */

export type Call = {
  /** A name for spend lines, `serp.task_post`. */
  endpoint: string
  request: Request
  /** Costs money (task_post, live endpoints). tasks_ready and task_get are free. */
  paid: boolean
  /** The day/month/week this request is for; with it the answer is cached by hash. */
  period?: string
  /** Task codes that count as success (default 20000). */
  okTaskCodes?: readonly number[]
}

export type Gateway = { call(c: Call): Promise<Envelope> }

export function requestHash(c: Pick<Call, 'request' | 'period'>): string {
  return createHash('sha256')
    .update(JSON.stringify([c.request.method, c.request.path, c.request.body ?? null, c.period ?? null]))
    .digest('hex')
}

export function gateway(deps: { client: Client; store: Store; settings: () => Promise<Settings>; now: () => Date }): Gateway {
  const { client, store } = deps
  return {
    async call(c) {
      const hash = c.period === undefined ? null : requestHash(c)
      if (hash !== null) {
        const cached = await store.rawGet(hash)
        if (cached) return cached.response as Envelope
      }
      const settings = await deps.settings()
      if (settings.monthlyLimitUsd === null) {
        throw moduleError(
          'spending_limit_unset',
          'DataForSEO is not used until an admin sets a monthly spending limit (dataforseo.settings_set monthlyLimitUsd).',
        )
      }
      if (c.paid) {
        const spent = await store.spendSince(monthStart(deps.now()))
        if (spent >= settings.monthlyLimitUsd) {
          throw moduleError(
            'spending_limit_reached',
            `This month's DataForSEO spend is $${spent.toFixed(4)}, at or over the monthly limit of $${settings.monthlyLimitUsd.toFixed(2)}. Nothing more is sent until next month or until an admin raises the limit.`,
            { spentUsd: spent, limitUsd: settings.monthlyLimitUsd },
          )
        }
      }
      let envelope: Envelope
      try {
        envelope = await client.send(c.endpoint, c.request)
      } catch (err) {
        if (err instanceof DataForSeoError && err.envelope) {
          await store.record({ hash: null, endpoint: c.endpoint, request: c.request.body ?? null, response: err.envelope, cost: err.envelope.cost, at: deps.now() })
        }
        throw err
      }
      try {
        checkTasks(c.endpoint, envelope, c.okTaskCodes ?? [OK])
      } catch (err) {
        await store.record({ hash: null, endpoint: c.endpoint, request: c.request.body ?? null, response: envelope, cost: envelope.cost, at: deps.now() })
        throw err
      }
      await store.record({ hash, endpoint: c.endpoint, request: c.request.body ?? null, response: envelope, cost: envelope.cost, at: deps.now() })
      return envelope
    },
  }
}
