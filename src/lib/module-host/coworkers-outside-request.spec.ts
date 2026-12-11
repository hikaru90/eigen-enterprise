import { describe, expect, it } from 'vitest'
import { appDbAsyncLocal, appReservedSqlAsyncLocal, type AppDatabase } from '$lib/server/db/context'
import { billingUserAsyncLocal, tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import type postgres from 'postgres'
import { officialSdkAgentRuntime } from './official-sdk'

/** Moved from the co-workers module (co-workers on the SDK): the host leaves the request scope for a work run. */
const outsideRequestDb = <T,>(fn: () => T): T => officialSdkAgentRuntime.tasks.outsideRequest(fn)

describe('agent runtime: tasks.outsideRequest', () => {
  it('drops the request’s DB handle, reserved connection and person scope (a work run outlives its request)', async () => {
    const db = {} as AppDatabase
    const reserved = {} as postgres.Sql
    const seen = await appDbAsyncLocal.run(db, () =>
      appReservedSqlAsyncLocal.run(reserved, () =>
        tenantUserAsyncLocal.run('u1', () =>
          billingUserAsyncLocal.run('u1', () =>
            outsideRequestDb(async () => {
              await Promise.resolve()
              return [
                appDbAsyncLocal.getStore(),
                appReservedSqlAsyncLocal.getStore(),
                tenantUserAsyncLocal.getStore(),
                billingUserAsyncLocal.getStore(),
              ]
            }),
          ),
        ),
      ),
    )
    expect(seen).toEqual([undefined, undefined, undefined, undefined])
  })
})
