// Moved from modules/drive (drive on the SDK): the Drive storage tools against the core's real
// storage admin (S3 settings, the copy job), which the module reaches only through ctx.blobs.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ToolContext } from '../../../contracts/sdk/official'
import { createDriveStorageAdmin } from '$lib/server/drive-files/live-storage'
import { memoryObjectStore } from '$lib/server/drive-files/s3-store'
import { memoryDriveStorageRepo } from '$lib/server/drive-files/storage-config'
import { driveManifest } from '../../../modules/drive/manifest'
import { createDriveStorageTools, DRIVE_STORAGE_TOOL_NAMES } from '../../../modules/drive/storage-tools'
import { bindTestHost, testRequireHuman } from '../../../contracts/sdk/official/test-kernel'

// Refusals are the host's (toolError): the test kernel binds its stand-in host.
bindTestHost()

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

async function setup(role: 'owner' | 'admin' | 'member' = 'owner') {
  const root = await mkdtemp(join(tmpdir(), 'ee-drive-storage-tools-'))
  dirs.push(root)
  const repo = memoryDriveStorageRepo()
  const admin = createDriveStorageAdmin({ repo, env: { TENANT_MASTER_KEY: 'k' }, localRoot: () => root, objectsFor: () => memoryObjectStore() })
  const tools = createDriveStorageTools({ admin: () => admin, roleOf: async () => role, hosting: testRequireHuman })
  const run = (name: string, input: unknown, ctx: Partial<ToolContext> = {}) =>
    tools.find((t) => t.name === name)!.handler({ principal: { id: 'u1', kind: 'human', roles: ['admin'] }, ...ctx } as ToolContext, input)
  return { admin, run, tools }
}
const input = { bucket: 'acme-drive', region: 'eu-central-1', access_key_id: 'AK', secret_access_key: 'SECRET' }

describe('drive.storage_* tools', () => {
  it('are registered on the Drive manifest; the writes are approval-gated', () => {
    for (const n of DRIVE_STORAGE_TOOL_NAMES) expect(driveManifest.tools).toContain(n)
    expect(driveManifest.approvalGated).toEqual(expect.arrayContaining(['drive.storage_set_s3', 'drive.storage_migrate_start']))
  })

  it('get reads the local default; set_s3 tests and saves; the secret is never in an answer', async () => {
    const { run } = await setup()
    expect(await run('drive.storage_get', {})).toMatchObject({ backend: 'local' })
    const saved = await run('drive.storage_set_s3', input)
    expect(saved).toMatchObject({ backend: 's3', s3: { bucket: 'acme-drive', hasSecret: true } })
    expect(JSON.stringify(saved)).not.toContain('SECRET')
    expect(await run('drive.storage_test', {})).toMatchObject({ ok: true })
    expect(JSON.stringify(await run('drive.storage_get', {}))).not.toContain('SECRET')
  })

  it('the migrate job starts and its status is readable', async () => {
    const { run, admin } = await setup()
    await run('drive.storage_set_s3', input)
    expect(await run('drive.storage_migrate_start', {})).toMatchObject({ copy: { state: 'running' } })
    await admin.copyRunning()
    expect(await run('drive.storage_migrate_status', {})).toMatchObject({ state: 'done' })
  })

  it('a member is refused; the agent (not a direct human) cannot set S3 or start the copy', async () => {
    const member = await setup('member')
    await expect(member.run('drive.storage_get', {})).rejects.toThrow(/owner or an admin/)
    const { run } = await setup()
    const agent = { principal: { id: 'a1', kind: 'agent', roles: ['agent'] } } as Partial<ToolContext>
    await expect(run('drive.storage_set_s3', input, agent)).rejects.toThrow(/only a human/)
    await expect(run('drive.storage_migrate_start', {}, agent)).rejects.toThrow(/only a human/)
  })

  it('the activity line never carries the secret', async () => {
    const { tools } = await setup()
    const set = tools.find((t) => t.name === 'drive.storage_set_s3')!
    expect(set.activity!(input, undefined)).not.toContain('SECRET')
  })
})
