import { describe, expect, it, vi } from 'vitest'

vi.mock('./admin-db', () => ({ createAdminSql: vi.fn() }))

import { runWithTrace } from '$lib/server/activity/trace-context'
import { JOB_CAUSE_TRACE_KEY, withCause } from './enqueue'

const REPLY = '55555555-5555-4555-8555-555555555555'

describe('a queued job carries its cause (plan/reply-cost-complete.md)', () => {
  it('queued inside a trace, the job records that trace as its cause', async () => {
    const payload = await runWithTrace(REPLY, async () => withCause({ messageId: 'm-1' }))
    expect(payload).toEqual({ messageId: 'm-1', [JOB_CAUSE_TRACE_KEY]: REPLY })
  })

  it('queued outside any trace, the payload stays as given', () => {
    expect(withCause({ messageId: 'm-1' })).toEqual({ messageId: 'm-1' })
  })

  it('an explicit cause is kept as given', async () => {
    const other = '66666666-6666-4666-8666-666666666666'
    const payload = await runWithTrace(REPLY, async () => withCause({ [JOB_CAUSE_TRACE_KEY]: other }))
    expect(payload).toEqual({ [JOB_CAUSE_TRACE_KEY]: other })
  })
})
