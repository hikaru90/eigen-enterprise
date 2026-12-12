// Drive's sheet_protect (its verified bundle, hikaru90/ee-mod-drive in modules.lock.json) through the
// core's REAL registry and approval store: an approval keeps no password, and the approved call still
// reaches the tool with it. That the tool then protects (and unprotects) with that password is Drive's
// own spec (sheet-rules-tools.spec.ts in its repo).
import { describe, expect, it, vi } from 'vitest'
import { InMemoryApprovalStore, StaticApprovalPolicy } from '$lib/kernel/approvals'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolDescriptor } from '$lib/kernel/types'
import { loadDriveBundle } from '$lib/server/drive-files/drive-bundle-fixture'
import { testBrainPrincipal as delegatedPrincipal } from '../../../contracts/sdk/official/test-kernel'

const as = (id: string) => ({
  principal: delegatedPrincipal({ id, roles: ['member'] }, 'orchestrator'),
  requestId: 'r',
})

describe('drive.sheet_protect through the kernel registry', () => {
  it('an approval of drive.sheet_protect stores no password, and the approved call still runs with it', async () => {
    const { tools } = await loadDriveBundle()
    const tool = tools.find((t) => t.name === 'drive.sheet_protect')
    if (!tool) throw new Error('the drive bundle has no drive.sheet_protect')
    // The tool as Drive declares it (schema, audit class, redaction); its handler records what reaches it.
    const handler = vi.fn(async () => ({ ok: true }))
    const store = new InMemoryApprovalStore()
    const registry = new KernelRegistry({
      approvalPolicy: new StaticApprovalPolicy(new Set(['drive.sheet_protect'])),
      approvalStore: store,
    })
    registry.register({ ...tool, handler } as ToolDescriptor)
    const call = {
      file_id: 'f1',
      action: 'protect_sheet',
      sheet: 'Data',
      password: 'TOP_SECRET_PASSWORD',
    }
    await expect(registry.execute('drive.sheet_protect', call, as('alice'))).rejects.toMatchObject({
      code: 'approval_required',
    })
    expect(handler).not.toHaveBeenCalled()
    const [pending] = await store.listPending()
    expect(JSON.stringify(pending)).not.toContain('TOP_SECRET_PASSWORD')
    expect(pending!.input).toMatchObject({ action: 'protect_sheet', password: '[REDACTED]' })
    await store.decide(pending!.id, 'approved', 'owner')
    await registry.execute('drive.sheet_protect', call, as('alice'))
    // The approved call ran with the real password, not the redacted copy.
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0]![1]).toMatchObject({ action: 'protect_sheet', password: 'TOP_SECRET_PASSWORD' })
  })
})
