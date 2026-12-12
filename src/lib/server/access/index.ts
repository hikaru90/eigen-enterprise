import { moduleSource } from '$lib/kernel/cloudevents'
import { DbEventSink } from '$lib/kernel/db-stores'
import { emitKernelEvent } from '$lib/kernel/events'
import { dbAccessStore } from './db-store'
import { createAccess, type AccessAudit } from './service'

export * from './types'
export { createAccess, subjectKey, type Access, type AccessDeps, type AccessStore, type ResourceBatchResolver, type ResourceResolver } from './service'

/**
 * kernel_events through the sink the app kernel uses (modules/index buildKernel: DbEventSink over
 * companyDb, request-scoped inside a request). Not via appKernel(): a grant write must not compose
 * the whole app (boot loads every module bundle), e.g. in a process that hosts one module itself.
 */
const auditSink = new DbEventSink(async () => (await import('$lib/server/db')).companyDb())

/** Every grant change lands in kernel_events (Overview activity, audit). */
export const kernelAudit: AccessAudit = async ({ type, principalId, payload }) => {
  await emitKernelEvent(auditSink, { type, principalId, source: moduleSource('members'), payload })
}

/** The live access contract (Postgres + kernel audit). Drive and Messages register their resolvers at load. */
export const access = createAccess({ store: dbAccessStore, audit: kernelAudit })

export const canAccess = access.canAccess
export const canAccessMany = access.canAccessMany
export const listGrants = access.listGrants
export const setGrants = access.setGrants
export const initializeGrants = access.initializeGrants
export const registerResourceResolver = access.registerResourceResolver
