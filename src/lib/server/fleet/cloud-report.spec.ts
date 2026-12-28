import { describe, expect, it } from 'vitest'
import { SubstrateError, SubstrateUnavailableError } from '$lib/server/ee/client'
import { cloudReportFrom, readCloudReport } from './cloud-report'

const REPORT = { protocol: 1, eeVersion: '0.6.25', features: [], release: null, health: { os: 'healthy', reconcileError: null }, seats: 2, hosts: [], disk: null, backup: null, ignoredFields: [] }

describe('kernel.cloud_report read', () => {
  it('not managed: nothing is sent; managed without a report yet; the last report exactly as sent', () => {
    expect(cloudReportFrom(null)).toEqual({ state: 'not_hosted', controlPlane: null, sentAt: null, report: null })
    expect(cloudReportFrom({ controlPlane: 'https://cloud.example.com', sent: null })).toEqual({ state: 'not_sent_yet', controlPlane: 'https://cloud.example.com', sentAt: null, report: null })
    expect(cloudReportFrom({ controlPlane: 'https://cloud.example.com', sent: { at: '2026-12-28T10:00:00.000Z', report: REPORT } })).toEqual({
      state: 'sent',
      controlPlane: 'https://cloud.example.com',
      sentAt: '2026-12-28T10:00:00.000Z',
      report: REPORT,
    })
  })

  it('an ee from before the field, or a malformed one, fails loud', () => {
    expect(() => cloudReportFrom(undefined)).toThrow(SubstrateError)
    expect(() => cloudReportFrom({ controlPlane: 'https://cloud.example.com' })).toThrow(/malformed/)
    expect(() => cloudReportFrom({ controlPlane: 'https://cloud.example.com', sent: { at: 'yesterday', report: REPORT } })).toThrow(/malformed/)
  })

  it('a server not under ee sends nothing; any other ee failure is thrown', async () => {
    const down = { status: async () => Promise.reject(new SubstrateUnavailableError('ENOENT')) }
    expect((await readCloudReport(down as never)).state).toBe('not_hosted')
    const broken = { status: async () => Promise.reject(new SubstrateError(500, 'boom')) }
    await expect(readCloudReport(broken as never)).rejects.toThrow('boom')
    const fine = { status: async () => ({ fleetReport: { controlPlane: 'https://cloud.example.com', sent: null } }) }
    expect((await readCloudReport(fine as never)).state).toBe('not_sent_yet')
  })
})
