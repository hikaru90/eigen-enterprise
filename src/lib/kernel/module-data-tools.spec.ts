import { wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import { describe, expect, it } from 'vitest'
import { createModuleDataTools, type ModuleDataPort, type ModuleDataView } from './module-data-tools'
import type { ToolContext } from './types'

/** kernel.module_data_* (plan/phase-module-tables.md T3): a removed module's tables go only on an explicit, confirmed admin delete. */

const admin: ToolContext = { principal: { id: 'u-admin', kind: 'human', roles: ['admin'] }, requestId: 'r' }
const member: ToolContext = { principal: { id: 'u-member', kind: 'human', roles: ['member'] }, requestId: 'r' }

function fake(views: ModuleDataView[]) {
  const removed: string[] = []
  const port: ModuleDataPort = {
    list: async () => views.filter((v) => !removed.includes(v.moduleId)),
    remove: async (id) => {
      removed.push(id)
      return { schemaDropped: true, roleDropped: true, migrations: 2 }
    },
  }
  const tools = createModuleDataTools({ port })
  const run = (name: string, input: unknown, ctx = admin) => tools.find((t) => t.name === name)!.handler(ctx, input)
  return { removed, run, tools }
}

const gone: ModuleDataView = { moduleId: 'x-tracker', schema: 'mod_x_tracker', tables: 2, bytes: 16384, installed: false, bookkeeping: false }
const live: ModuleDataView = { moduleId: 'contacts', schema: 'mod_contacts', tables: 1, bytes: 8192, installed: true, bookkeeping: false }

describe('kernel.module_data_*', () => {
  it('lists every module schema with whether its module is installed', async () => {
    const { run } = fake([gone, live])
    await expect(run('kernel.module_data_list', {})).resolves.toEqual({ modules: [gone, live] })
  })

  it('deletes a removed module’s data only when confirmed with its id', async () => {
    const { run, removed } = fake([gone, live])
    await expect(run('kernel.module_data_delete', { module_id: 'x-tracker', confirm: 'yes' })).rejects.toMatchObject({
      code: 'invalid_input',
      message: expect.stringMatching(/confirm with its id/),
    })
    expect(removed).toEqual([])
    await expect(run('kernel.module_data_delete', { module_id: 'x-tracker', confirm: 'x-tracker' })).resolves.toEqual({
      moduleId: 'x-tracker',
      schemaDropped: true,
      roleDropped: true,
      migrations: 2,
    })
    expect(removed).toEqual(['x-tracker'])
  })

  it('never deletes a removed module’s data while it holds the company’s books', async () => {
    const { run, removed } = fake([{ ...gone, moduleId: 'business-ledger', schema: 'mod_business_ledger', bookkeeping: true }])
    await expect(run('kernel.module_data_delete', { module_id: 'business-ledger', confirm: 'business-ledger' })).rejects.toMatchObject({
      code: 'invalid_input',
      message: expect.stringMatching(/must be kept/),
    })
    expect(removed).toEqual([])
  })

  it('refuses an installed module, a module without tables, and anyone but an admin', async () => {
    const { run, removed } = fake([gone, live])
    await expect(run('kernel.module_data_delete', { module_id: 'contacts', confirm: 'contacts' })).rejects.toMatchObject({
      message: expect.stringMatching(/still installed/),
    })
    await expect(run('kernel.module_data_delete', { module_id: 'drive', confirm: 'drive' })).rejects.toMatchObject({
      message: expect.stringMatching(/no stored tables/),
    })
    await expect(run('kernel.module_data_list', {}, member)).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(run('kernel.module_data_delete', { module_id: 'x-tracker', confirm: 'x-tracker' }, member)).rejects.toMatchObject({
      code: 'permission_denied',
    })
    expect(removed).toEqual([])
  })

  it('the delete is a destructive, admin-only tool that says what it did', () => {
    const { tools } = fake([])
    const del = tools.find((t) => t.name === 'kernel.module_data_delete')!
    expect(del).toMatchObject({ auditClass: 'mutate', approvalRisk: 'destructive', permission: { roles: ['admin'] } })
    expect(wordFact(del.activity!({ module_id: 'x-tracker' }, null) as StoredFact, 'en')).toBe('Deleted the stored data of the removed module x-tracker')
  })
})
