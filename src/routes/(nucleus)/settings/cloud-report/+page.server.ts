import type { PageServerLoad } from './$types'
import type { CloudReportView } from '$lib/kernel/cloud-report-tools'
import { m } from '$lib/paraglide/messages.js'
import { requireCapability } from '$lib/server/auth/require-capability'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * Settings → What eigenEnterprise Cloud sees (owner and admins): the last report this server sent to the hosting,
 * exactly as sent. A client of kernel.cloud_report, run as the person reading it.
 */

/** Overridable in tests. */
export const _cloudReportDeps: { run: PersonRunner } = { run: personRun }

export const load: PageServerLoad = async ({ locals }): Promise<{ cloudReport: CloudReportView }> => {
  const { user } = await requireCapability(locals, 'security.manage', m.cloud_report_admins_only())
  return { cloudReport: await _cloudReportDeps.run<CloudReportView>(user, 'kernel.cloud_report', {}) }
}
