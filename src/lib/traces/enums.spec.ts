import { describe, expect, it } from 'vitest'
import { userJobTypeEnum } from '$lib/server/db/schema'
import { JOB_TYPES } from './enums'

// The Tier A allowlist spec moved with the span builder into the traces module (modules/traces/allowlist.spec.ts).

describe('the core’s trace vocabulary', () => {
  it('JOB_TYPES mirrors user_job_queue job types exactly', () => {
    expect([...JOB_TYPES].sort()).toEqual([...userJobTypeEnum].sort())
  })
})
