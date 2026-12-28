import type { ToolContext } from './types'
import { describe, expect, it, vi } from 'vitest'
import { cloudReportSchema, createCloudReportTools, KERNEL_CLOUD_REPORT_TOOL_NAMES, type CloudReportView } from './cloud-report-tools'

const admin: ToolContext = { principal: { id: 'ana', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r' }
const bot: ToolContext = { principal: { id: 'bot', kind: 'agent', roles: ['admin'] }, requestId: 'r' }
const view: CloudReportView = { state: 'sent', controlPlane: 'https://cloud.example.com', sentAt: '2026-12-28T10:00:00.000Z', report: { protocol: 1, seats: 2 } }

describe('kernel.cloud_report', () => {
  it('a read for the owner and admins, answering the last report as the port has it', async () => {
    const port = { read: vi.fn(async () => view) }
    const [tool] = createCloudReportTools({ port })
    expect(createCloudReportTools({ port }).map((t) => t.name)).toEqual([...KERNEL_CLOUD_REPORT_TOOL_NAMES])
    expect(tool!.auditClass).toBe('read')
    expect(tool!.permission.roles).toEqual(['admin'])
    expect(cloudReportSchema.parse(await tool!.handler(admin, {}))).toEqual(view)
  })

  it('runs as a person only', async () => {
    const [tool] = createCloudReportTools({ port: { read: async () => view } })
    await expect(tool!.handler(bot, {})).rejects.toThrow(/no person/)
  })
})
