import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { companyHandleOf } from 'eigen-sdk/official'
import { driveContext } from './context'
import type * as driveSchema from './schema'
import type * as sheetLiveSchema from './sheet-live/schema'

/** Drive's typed handle: its own tables (they still live in the company schema; schema.ts). */
export type DriveDatabase = PostgresJsDatabase<typeof driveSchema & typeof sheetLiveSchema>

/**
 * Drive tables carry no RLS: the request-scoped handle when there is one, the pooled app handle
 * otherwise (ctx.companyHandle, the legacy path until the tables are adopted into mod_drive).
 */
export async function driveDb(): Promise<DriveDatabase> {
  return drizzle(await companyHandleOf(driveContext()).current()) as DriveDatabase
}
