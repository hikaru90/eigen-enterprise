import { socketTransport, SubstrateError, type EeTransport } from './client'

/**
 * Per-app resource usage from ee (`GET /v1/usage/<workload>`, ee/src/usage.ts): memory now/peak
 * of the live unit and the network bytes systemd counted since that unit last started.
 * A metric ee could not read arrives as `{ available: false, reason }`, never as zero.
 */

export type UsageMetric = { available: true; bytes: number } | { available: false; reason: string }

export type AppUsage = {
  workload: string
  unit: string | null
  state: string | null
  /** When the unit last started; the network counters count from here. */
  since: string | null
  memory: { current: UsageMetric; peak: UsageMetric }
  network: { ingress: UsageMetric; egress: UsageMetric }
  readAt: string
}

export async function fetchAppUsage(
  workload: string,
  transport: EeTransport = socketTransport(),
): Promise<AppUsage> {
  const { status, data } = await transport('GET', `/v1/usage/${encodeURIComponent(workload)}`)
  if (status >= 400) {
    const p = data as { detail?: string; type?: string } | null
    throw new SubstrateError(status, p?.detail ?? `HTTP ${status}`, p?.type ?? null, data)
  }
  const usage = (data as { usage?: AppUsage } | null)?.usage
  if (!usage)
    throw new SubstrateError(502, 'ee answered /v1/usage without a usage object', null, data)
  return usage
}
