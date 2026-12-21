import type { ArchivePort } from '$lib/kernel/archive-tools'
import { companyDb } from '$lib/server/db'
import { verifyLedger } from '$lib/server/ledger/verify'
import type { ArchiveDeps } from './service'
import {
  archiveAddRendition,
  archiveAmend,
  archiveCounts,
  archiveGet,
  archiveHistory,
  archiveHold,
  archiveHolds,
  archiveLink,
  archiveList,
  archivePut,
  archiveReadBlob,
  archiveRelease,
  archiveSettings,
  archiveVoid,
  setArchiveSettings,
  verifyArchiveBlobs,
} from './service'
import { liveArchiveStore } from './store'

/** The archive over the company database (kernel tables, no RLS) and the sealed store from process env. */
export function liveArchiveDeps(): ArchiveDeps {
  return { db: companyDb(), store: liveArchiveStore(process.env) }
}

/** The kernel's archive tools over the live archive (archive-tools.ts). */
export const liveArchivePort: ArchivePort = {
  member: async (userId) => {
    const { dbMemberStore } = await import('$lib/server/members/db-store')
    const m = await dbMemberStore.getMember(userId)
    return m ? { name: m.name, admin: m.role === 'owner' || m.role === 'admin' } : null
  },
  assertLedger: async () => (await import('$lib/server/plan')).planGate.assertLedger(),
  list: (input) => archiveList(liveArchiveDeps(), input),
  get: (id) => archiveGet(liveArchiveDeps(), id),
  history: (id) => archiveHistory(liveArchiveDeps(), id),
  readFile: (id, renditionId) => archiveReadBlob(liveArchiveDeps(), id, renditionId),
  counts: () => archiveCounts(liveArchiveDeps()),
  holds: (input) => archiveHolds(liveArchiveDeps(), input),
  settings: () => archiveSettings(liveArchiveDeps()),
  put: (actor, input) => archivePut(liveArchiveDeps(), actor, input),
  amend: (actor, id, input) => archiveAmend(liveArchiveDeps(), actor, id, input),
  void: (actor, id, reason) => archiveVoid(liveArchiveDeps(), actor, id, reason),
  link: (actor, id, toRef, relation) => archiveLink(liveArchiveDeps(), actor, id, toRef, relation),
  addRendition: (actor, id, input) => archiveAddRendition(liveArchiveDeps(), actor, id, input),
  hold: (actor, scope, reason, note) => archiveHold(liveArchiveDeps(), actor, scope, reason, note),
  release: (actor, holdId, reason) => archiveRelease(liveArchiveDeps(), actor, holdId, reason),
  setSettings: (actor, input) => setArchiveSettings(liveArchiveDeps(), actor, input),
  verify: async () => {
    const deps = liveArchiveDeps()
    const [ledger, blobs] = await Promise.all([verifyLedger(deps.db, 'archive'), verifyArchiveBlobs(deps)])
    return { ledger, blobs }
  },
}
