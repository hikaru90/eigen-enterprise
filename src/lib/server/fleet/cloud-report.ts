import { z } from 'zod'
import type { CloudReportView } from '$lib/kernel/cloud-report-tools'
import { EeClient, SubstrateError, SubstrateUnavailableError } from '$lib/server/ee/client'

/**
 * kernel.cloud_report's read: ee keeps the last report that left the box and names it on GET /v1/status
 * (`fleetReport`, ee/src/fleet/activity.ts). Not under ee (a development or test server) or not enrolled with a
 * hosting: nothing is sent.
 */

const fleetReportSchema = z
  .object({
    controlPlane: z.string().url(),
    sent: z.object({ at: z.iso.datetime({ offset: true }), report: z.record(z.string(), z.unknown()) }).strict().nullable(),
  })
  .strict()
  .nullable()

/** ee's `fleetReport`, strictly; an ee from before the field can't say, and that fails loud. */
export function cloudReportFrom(raw: unknown): CloudReportView {
  if (raw === undefined) throw new SubstrateError(502, 'This server’s ee does not say what it sends to the hosting yet (it is older than this page). Update the server, then look again.')
  const parsed = fleetReportSchema.safeParse(raw)
  if (!parsed.success) throw new SubstrateError(502, `ee answered a malformed fleetReport: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`)
  const r = parsed.data
  if (r === null) return { state: 'not_hosted', controlPlane: null, sentAt: null, report: null }
  if (r.sent === null) return { state: 'not_sent_yet', controlPlane: r.controlPlane, sentAt: null, report: null }
  return { state: 'sent', controlPlane: r.controlPlane, sentAt: r.sent.at, report: r.sent.report }
}

export async function readCloudReport(client: Pick<EeClient, 'status'> = new EeClient()): Promise<CloudReportView> {
  let raw: unknown
  try {
    raw = (await client.status()).fleetReport
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) return { state: 'not_hosted', controlPlane: null, sentAt: null, report: null }
    throw err
  }
  return cloudReportFrom(raw)
}
