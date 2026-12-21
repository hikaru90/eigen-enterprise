import { companyDb } from '$lib/server/db'
import type { ArchiveDeps } from './service'
import { liveArchiveStore } from './store'

/** The archive over the company database (kernel tables, no RLS) and the sealed store from process env. */
export function liveArchiveDeps(): ArchiveDeps {
  return { db: companyDb(), store: liveArchiveStore(process.env) }
}
