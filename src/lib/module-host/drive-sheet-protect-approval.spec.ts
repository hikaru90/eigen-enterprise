// Moved from modules/drive/sheet-rules-tools.spec.ts (drive on the SDK): Drive's sheet_protect
// through the core's REAL registry and approval store — an approval keeps no password.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { InMemoryApprovalStore, StaticApprovalPolicy } from '$lib/kernel/approvals'
import { KernelRegistry } from '$lib/kernel/registry'
import { testBrainPrincipal as delegatedPrincipal, diskBlobStore } from '../../../contracts/sdk/official/test-kernel'
import { sheetProtectionOf } from '../../../contracts/sdk/official/office/xlsx/protection'
import { buildXlsx, num, row, str } from '../../../contracts/sdk/official/office/xlsx/test-utils/build-xlsx'
import { openWorkbook } from '../../../contracts/sdk/official/office/xlsx/workbook'
import { memoryEditLockStore } from '../../../modules/drive/locks'
import { memoryDriveAccess } from '../../../modules/drive/memory-access'
import { createDriveService, type Actor } from '../../../modules/drive/service'
import { memoryDriveStore } from '../../../modules/drive/store'
import { createDriveTools } from '../../../modules/drive/tools'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const alice: Actor = { kind: 'user', userId: 'alice' }
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const bookBytes = () =>
  buildXlsx({
    strings: ['Label', 'Yes', 'No'],
    sheets: [
      {
        name: 'Data',
        rows:
          row(1, str('A1', 0) + num('B1', 10) + num('C1', 50)) +
          row(2, str('A2', 1) + num('B2', 120) + num('C2', 200)),
      },
      { name: 'Notes', rows: row(1, num('A1', 1)) },
    ],
  })

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'drive-sheet-rules-'))
  dirs.push(dir)
  const drive = createDriveService({
    store: memoryDriveStore(),
    blobs: diskBlobStore(dir, Buffer.alloc(32, 7)),
    access: memoryDriveAccess({ users: { alice: { role: 'member' } } }),
    maxUploadBytes: 1 << 22,
    locks: memoryEditLockStore(),
  })
  const tools = createDriveTools({ service: async () => drive })
  const tool = (n: string) => tools.find((t) => t.name === n)!
  const as = (id: string) => ({
    principal: delegatedPrincipal({ id, roles: ['member'] }, 'orchestrator'),
    requestId: 'r',
  })
  const f = await drive.upload(alice, null, { name: 'rules.xlsx', bytes: bookBytes(), mime: XLSX }, 'fail')
  const reread = async () => openWorkbook((await drive.readFile(alice, f.id)).bytes)
  return { drive, tool, as, f, reread }
}

describe('drive.sheet_protect through the kernel registry', () => {
  it('an approval of drive.sheet_protect stores no password, and the approved call still protects with it', async () => {
    const { tool, as, f, reread } = await setup()
    const store = new InMemoryApprovalStore()
    const registry = new KernelRegistry({
      approvalPolicy: new StaticApprovalPolicy(new Set(['drive.sheet_protect'])),
      approvalStore: store,
    })
    registry.register(tool('drive.sheet_protect'))
    const call = {
      file_id: f.id,
      action: 'protect_sheet',
      sheet: 'Data',
      password: 'TOP_SECRET_PASSWORD',
    }
    await expect(registry.execute('drive.sheet_protect', call, as('alice'))).rejects.toMatchObject({
      code: 'approval_required',
    })
    const [pending] = await store.listPending()
    expect(JSON.stringify(pending)).not.toContain('TOP_SECRET_PASSWORD')
    expect(pending!.input).toMatchObject({ action: 'protect_sheet', password: '[REDACTED]' })
    await store.decide(pending!.id, 'approved', 'owner')
    await registry.execute('drive.sheet_protect', call, as('alice'))
    expect(sheetProtectionOf(await reread(), 'Data')?.hasPassword).toBe(true)
    // The approved call ran with the real password: it unprotects.
    await tool('drive.sheet_protect').handler(as('alice'), {
      file_id: f.id,
      action: 'unprotect_sheet',
      sheet: 'Data',
      password: 'TOP_SECRET_PASSWORD',
    })
    expect(sheetProtectionOf(await reread(), 'Data')).toBeNull()
  })
})
