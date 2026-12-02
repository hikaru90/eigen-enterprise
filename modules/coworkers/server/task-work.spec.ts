import { describe, expect, it } from 'vitest'
import { appDbAsyncLocal, appReservedSqlAsyncLocal, type AppDatabase } from '$lib/server/db/context'
import { billingUserAsyncLocal, tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import type postgres from 'postgres'
import { outsideRequestDb } from './task-work'

describe('outsideRequestDb', () => {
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
