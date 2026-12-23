import type { OperationsPort } from '$lib/kernel/operations-tools'
import { roleCan } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import { withDbUser } from '$lib/server/db'
import { EeClient, SubstrateError, SubstrateUnavailableError } from '$lib/server/ee/client'
import { companyStorage } from '$lib/server/company/live'
import { recropCompanyLogo, uploadCompanyLogo } from '$lib/server/company/logo-actions'
import { removeCompanyLogo } from '$lib/server/company/service'

/**
 * The live OperationsPort ($lib/kernel/operations-tools): the same services
 * Settings → Company (logo), Settings → Backups (?/run) and Settings →
 * Updates (?/update) call, each in the acting person's own scope.
 */
/** The release a tarball belongs to, as ee's releaseOf (ee/src/upgrade.ts); null for a name of another shape. */
const RELEASE_TARBALL = /^(eigenenterprise-\d+\.\d+\.\d+-[0-9a-f]{12})-linux-(?:x64|arm64)\.tar\.gz$/
function releaseName(tarball: string): string | null {
  return RELEASE_TARBALL.exec(tarball)?.[1] ?? null
}

export const liveOperationsPort: OperationsPort = {
  can: async (userId, capability) => {
    const role = await getUserRole(userId)
    return capability === 'owner' ? role === 'owner' : roleCan(role, capability)
  },
  setLogo: (userId, input) => withDbUser(userId, () => uploadCompanyLogo(input, userId, companyStorage())),
  recropLogo: (userId, crop) => withDbUser(userId, () => recropCompanyLogo(crop, userId, companyStorage())),
  removeLogo: (userId) => withDbUser(userId, () => removeCompanyLogo(userId, companyStorage())),
  runBackup: async (author) => {
    const { run } = await new EeClient().runBackup({ author })
    return { runId: run.id }
  },
  encryptionStatus: async () => {
    const v = await new EeClient().volume()
    return {
      state: v.state,
      keyKeptAt: v.cloud,
      encryptedAt: v.encryptedAt,
      plainCopiesGoneAt: v.wipedAt,
      managed: v.managed,
      lastBackupAt: v.backup.lastAt,
      waiting: v.waiting && { for: v.waiting.for, until: v.waiting.until },
      job: v.job && { id: v.job.id, status: v.job.status, step: v.job.step, error: v.job.error, endedAt: v.job.endedAt },
    }
  },
  releaseStatus: async () => {
    const client = new EeClient()
    const info = await client.upgrade()
    const installed = info.installed ? { release: releaseName(info.installed.tarball), tarball: info.installed.tarball, version: info.installed.version } : null
    const job = info.job
      ? { id: info.job.id, release: info.job.release, status: info.job.status, step: info.job.step, error: info.job.error, endedAt: info.job.endedAt }
      : null
    const lastOutcome = info.lastOutcome
    // As Settings → Updates: nothing to look up while an update runs, or on a box its hosting provider updates.
    if (info.managed || info.job?.status === 'running') return { installed, managed: info.managed, plan: info.plan, latest: null, latestError: null, job, lastOutcome, rollback: null }
    const plan = await client.rollbackPlan()
    const rollback = { to: plan.to ? releaseName(plan.to) : null, refused: plan.refused }
    try {
      const { latest } = await client.latestRelease()
      return {
        installed,
        managed: false,
        plan: info.plan,
        latest: { release: latest.name, version: latest.version, state: latest.state, notes: latest.notes },
        latestError: null,
        job,
        lastOutcome,
        rollback,
      }
    } catch (err) {
      if (err instanceof SubstrateError || err instanceof SubstrateUnavailableError)
        return { installed, managed: false, plan: info.plan, latest: null, latestError: err.message, job, lastOutcome, rollback }
      throw err
    }
  },
  installRelease: async (release, author) => {
    const { job } = await new EeClient().startUpgrade({ release, author })
    return { jobId: job.id, status: job.status }
  },
  rollbackRelease: (author, to) => new EeClient().rollback({ author, ...(to !== undefined ? { to } : {}) }),
}
