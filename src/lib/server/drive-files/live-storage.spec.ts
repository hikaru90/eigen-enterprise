import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDriveStorageAdmin } from './live-storage'
import { memoryObjectStore, type ObjectStore } from './s3-store'
import { memoryDriveStorageRepo, type S3Settings } from './storage-config'
import { diskBlobStore, driveBlobKey } from './storage'

const ENV = { TENANT_MASTER_KEY: 'k' }
const HOSTED = { ...ENV, EE_FILE_STORAGE: 'cloud', EE_DOMAINS_API_BASE: 'https://cloud.example', EE_DOMAINS_TOKEN: 't'.repeat(40) }
const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})
const s: S3Settings = { bucket: 'bkt', region: 'eu-central-1', endpoint: null, prefix: '', pathStyle: false, accessKeyId: 'AK', secretAccessKey: 'SECRET' }

async function admin(objects: ObjectStore = memoryObjectStore(), env: Record<string, string | undefined> = ENV) {
  const root = await mkdtemp(join(tmpdir(), 'ee-drive-admin-'))
  dirs.push(root)
  const repo = memoryDriveStorageRepo()
  return { root, repo, objects, admin: createDriveStorageAdmin({ repo, env, localRoot: () => root, objectsFor: () => objects }) }
}

describe('DriveStorageAdmin', () => {
  it('local is the default; testing with nothing saved says so', async () => {
    const { admin: a } = await admin()
    expect(await a.get()).toMatchObject({ backend: 'local', s3: null })
    await expect(a.test(null)).rejects.toThrow(/No S3 settings are saved/)
  })

  it('says when the hosting keeps the files, before and after an own bucket is saved', async () => {
    const { admin: own } = await admin()
    expect(await own.get()).toMatchObject({ backend: 'local', hosted: false })
    const { admin: a } = await admin(memoryObjectStore(), HOSTED)
    expect(await a.get()).toMatchObject({ backend: 'local', hosted: true })
    expect(await a.setS3(s, 'human:u1')).toMatchObject({ backend: 's3', hosted: true })
    await expect(a.startCopy()).rejects.toThrow(/nothing to copy/)
  })

  it('setS3 tests first: a failing round trip saves nothing', async () => {
    const bad: ObjectStore = { ...memoryObjectStore(), put: async () => { throw new Error('SignatureDoesNotMatch') } }
    const { admin: a, repo } = await admin(bad)
    await expect(a.setS3(s, 'human:u1')).rejects.toThrow(/SignatureDoesNotMatch/)
    expect(await repo.read()).toBeNull()
  })

  it('setS3 saves after a passing test; the view hides the secret; test(null) uses the saved settings', async () => {
    const { admin: a } = await admin()
    const view = await a.setS3(s, 'human:u1')
    expect(view).toMatchObject({ backend: 's3', s3: { bucket: 'bkt', hasSecret: true } })
    expect(JSON.stringify(view)).not.toContain('SECRET')
    expect(await a.test(null)).toMatchObject({ ok: true, bucket: 'bkt' })
    expect(await a.test({ ...s, secretAccessKey: null })).toMatchObject({ ok: true })
  })

  it('startCopy refuses without S3, then copies in the background with readable progress', async () => {
    const { admin: a, root } = await admin()
    await expect(a.startCopy()).rejects.toThrow(/not configured/)
    const local = diskBlobStore(root, driveBlobKey(ENV))
    await local.put(Buffer.from('one'))
    await local.put(Buffer.from('two'))
    await a.setS3(s, 'human:u1')
    const started = await a.startCopy()
    expect(started.copy.state).toBe('running')
    await a.copyRunning()
    expect((await a.get()).copy).toMatchObject({ state: 'done', total: 2, copied: 2 })
    await a.startCopy()
    await a.copyRunning()
    expect((await a.get()).copy).toMatchObject({ state: 'done', copied: 0, skipped: 2 })
  })
})
