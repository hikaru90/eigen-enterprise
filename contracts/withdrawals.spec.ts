import { describe, expect, it } from 'vitest'
import { withdrawalViolations } from './classify'
import { WITHDRAWALS } from './withdrawals'

describe('withdrawals (tools the owner removed without a deprecation window)', () => {
  // Hand-written on purpose: a new exception to the contract rules shows up in this diff.
  it('are exactly the makers’ hubs, Handover, the style gallery (2026-12-22) and Drive’s delete forever (2026-12-29)', () => {
    expect(WITHDRAWALS.map((w) => w.item)).toEqual([
      'tool:connect_hub.status',
      'tool:contribute_hub.get',
      'tool:contribute_hub.list',
      'tool:contribute_hub.revoke_install',
      'tool:module_hub.file',
      'tool:module_hub.get',
      'tool:module_hub.list',
      'tool:module_hub.summarize',
      'tool:module_hub.tree',
      'tool:module_hub.version',
      'tool:trace_hub.get',
      'tool:trace_hub.list',
      'tool:trace_hub.release_health',
      'tool:trace_hub.stats',
      'tool:handover.add_entry',
      'tool:handover.assign_entry',
      'tool:handover.create',
      'tool:handover.delete',
      'tool:handover.draft_entry',
      'tool:handover.get',
      'tool:handover.list',
      'tool:handover.remove_entry',
      'tool:handover.update_entry',
      'tool:brand.picker_choose',
      'tool:drive.delete_forever',
      'tool:drive.delete_forever_many',
    ])
    expect(new Set(WITHDRAWALS.map((w) => w.approvedOn))).toEqual(new Set(['2026-12-22', '2026-12-29']))
  })

  it('every entry is well-formed', () => {
    expect(WITHDRAWALS.flatMap(withdrawalViolations)).toEqual([])
  })
})
