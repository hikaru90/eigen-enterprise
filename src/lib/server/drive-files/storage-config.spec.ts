import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { memoryObjectStore, s3BlobStore, type ObjectStore } from './s3-store'
import {
  copyLocalBlobsToS3,
  driveBlobStoreFrom,
  driveStorageView,
  memoryDriveStorageRepo,
  openS3Secret,
  parseS3Settings,
  saveS3Settings,
  testS3RoundTrip,
  type S3Settings,
} from './storage-config'
import { blobPath, diskBlobStore, driveBlobKey, sha256Hex } from './storage'

const ENV = { TENANT_MASTER_KEY: 'test-master-key' }
const KEY = driveBlobKey(ENV)
const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})
async function tmp() {
  const d = await mkdtemp(join(tmpdir(), 'ee-drive-storage-'))
  dirs.push(d)
  return d
}
const settings: S3Settings = {
  bucket: 'acme-drive',
  region: 'eu-central-1',
  endpoint: null,
  prefix: 'acme',
  pathStyle: false,
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'super-secret-value',
}

describe('parseS3Settings', () => {
  it('takes a bucket, region, optional endpoint/prefix and the keys', () => {
    expect(
      parseS3Settings({ bucket: 'bkt', region: 'r', endpoint: 'https://fsn1.your-objectstorage.com', prefix: '/a/b/', path_style: true, access_key_id: 'k', secret_access_key: 's' }),
    ).toEqual({ bucket: 'bkt', region: 'r', endpoint: 'https://fsn1.your-objectstorage.com', prefix: 'a/b', pathStyle: true, accessKeyId: 'k', secretAccessKey: 's' })
  })
  it('refuses a non-https endpoint and blanks', () => {
    expect(() => parseS3Settings({ bucket: 'b', region: 'r', endpoint: 'ftp://x', access_key_id: 'k', secret_access_key: 's' })).toThrow()
    expect(() => parseS3Settings({ bucket: '', region: 'r', access_key_id: 'k', secret_access_key: 's' })).toThrow()
  })
})

describe('saving the S3 settings', () => {
  it('seals the secret; the view never carries it', async () => {
    const repo = memoryDriveStorageRepo()
    await saveS3Settings(repo, ENV, settings, 'human:u1')
    const row = (await repo.read())!
    expect(row.backend).toBe('s3')
    expect(row.secretSealed).not.toContain('super-secret-value')
    expect(openS3Secret(ENV, row.secretSealed!)).toBe('super-secret-value')
    const view = driveStorageView(row, false)
    expect(JSON.stringify(view)).not.toContain('super-secret-value')
    expect(JSON.stringify(view)).not.toContain(row.secretSealed!)
    expect(view).toMatchObject({ backend: 's3', s3: { bucket: 'acme-drive', hasSecret: true, accessKeyId: 'AKIAEXAMPLE' } })
  })
  it('keeps the saved secret when none is given again; refuses a first save without one', async () => {
    const repo = memoryDriveStorageRepo()
    await expect(saveS3Settings(repo, ENV, { ...settings, secretAccessKey: null }, 'human:u1')).rejects.toThrow(/secret access key/)
    await saveS3Settings(repo, ENV, settings, 'human:u1')
    await saveS3Settings(repo, ENV, { ...settings, bucket: 'other', secretAccessKey: null }, 'human:u1')
    const row = (await repo.read())!
    expect(row.bucket).toBe('other')
    expect(openS3Secret(ENV, row.secretSealed!)).toBe('super-secret-value')
  })
  it('the view of no row is the local default', () => {
    expect(driveStorageView(null, false)).toMatchObject({ backend: 'local', hosted: false, s3: null })
  })
})

describe('backend selection (driveBlobStoreFrom)', () => {
  it('no row: blobs on disk; S3 saved: new blobs in the bucket, old ones still readable', async () => {
    const root = await tmp()
    const repo = memoryDriveStorageRepo()
    const bucket = memoryObjectStore()
    const seen: string[] = []
    const blobs = driveBlobStoreFrom({
      repo,
      env: ENV,
      localRoot: root,
      objectsFor: (cfg) => {
        seen.push(cfg.secretAccessKey)
        return bucket
      },
    })
    const before = await blobs.put(Buffer.from('before'))
    expect(await diskBlobStore(root, KEY).has(before.sha256)).toBe(true)
    expect(bucket.dump().size).toBe(0)
    await saveS3Settings(repo, ENV, settings, 'human:u1')
    const after = await blobs.put(Buffer.from('after'))
    expect(await diskBlobStore(root, KEY).has(after.sha256)).toBe(false)
    expect(bucket.dump().size).toBe(1)
    expect(seen).toContain('super-secret-value')
    expect(Buffer.from(await blobs.get(before.sha256)).toString()).toBe('before')
    expect(Buffer.from(await blobs.get(after.sha256)).toString()).toBe('after')
  })
  it('a side area keeps its objects under <prefix>/<area>/, apart from Drive’s own blobs', async () => {
    const root = await tmp()
    const repo = memoryDriveStorageRepo()
    const bucket = memoryObjectStore()
    await saveS3Settings(repo, ENV, settings, 'human:u1')
    const drive = driveBlobStoreFrom({ repo, env: ENV, localRoot: root, objectsFor: () => bucket })
    const area = driveBlobStoreFrom({ repo, env: ENV, localRoot: join(root, 'mail-assets'), objectsFor: () => bucket, area: 'mail-assets' })
    const a = await area.put(Buffer.from('logo'))
    await drive.put(Buffer.from('doc'))
    const keys = [...bucket.dump().keys()]
    expect(keys.filter((k) => k.startsWith(`${settings.prefix}/mail-assets/drive/`))).toHaveLength(1)
    expect(keys.filter((k) => k.startsWith(`${settings.prefix}/drive/`))).toHaveLength(1)
    // Drive's listing (its blob sweep) never sees the area's bytes.
    expect((await drive.list()).map((b) => b.sha256)).not.toContain(a.sha256)
    expect(Buffer.from(await area.get(a.sha256)).toString()).toBe('logo')
  })
  it('an S3 write failure fails the write; nothing lands on disk', async () => {
    const root = await tmp()
    const repo = memoryDriveStorageRepo()
    await saveS3Settings(repo, ENV, settings, 'human:u1')
    const failing: ObjectStore = { ...memoryObjectStore(), put: async () => { throw new Error('S3 PutObject: AccessDenied') } }
    const blobs = driveBlobStoreFrom({ repo, env: ENV, localRoot: root, objectsFor: () => failing })
    await expect(blobs.put(Buffer.from('x'))).rejects.toThrow(/AccessDenied/)
    expect(await diskBlobStore(root, KEY).list()).toEqual([])
  })
})

describe('testS3RoundTrip', () => {
  it('writes, reads back and deletes one object under the prefix', async () => {
    const bucket = memoryObjectStore()
    const r = await testS3RoundTrip(bucket, 'acme/')
    expect(r.ok).toBe(true)
    expect(bucket.dump().size).toBe(0)
  })
  it('fails loud with the bucket error', async () => {
    const failing: ObjectStore = { ...memoryObjectStore(), put: async () => { throw new Error('InvalidAccessKeyId') } }
    await expect(testS3RoundTrip(failing, '')).rejects.toThrow(/InvalidAccessKeyId/)
  })
  it('fails when the bytes read back differ', async () => {
    const mem = memoryObjectStore()
    const liar: ObjectStore = { ...mem, get: async () => (async function* () { yield Buffer.from('other') })() }
    await expect(testS3RoundTrip(liar, '')).rejects.toThrow(/read back/)
  })
})

describe('copyLocalBlobsToS3', () => {
  async function setup() {
    const root = await tmp()
    const local = diskBlobStore(root, KEY)
    const bucket = memoryObjectStore()
    const nameKey = randomBytes(32)
    const remote = s3BlobStore({ objects: bucket, prefix: '', key: KEY, nameKey, stagingDir: join(root, 'staging') })
    const repo = memoryDriveStorageRepo()
    await saveS3Settings(repo, ENV, settings, 'human:u1')
    return { root, local, bucket, remote, repo, nameKey }
  }

  it('copies every disk blob as it is (sealed), records progress, and is idempotent', async () => {
    const { root, local, bucket, remote, repo } = await setup()
    const shas = [] as string[]
    for (const s of ['a', 'b', 'c']) shas.push((await local.put(Buffer.from(s))).sha256)
    const r = await copyLocalBlobsToS3({ localRoot: root, local, remote, repo })
    expect(r).toMatchObject({ state: 'done', total: 3, copied: 3, skipped: 0, failed: 0 })
    expect((await repo.read())!.copyState).toBe('done')
    for (const sha of shas) expect(Buffer.from(await remote.get(sha)).toString()).toMatch(/^[abc]$/)
    expect(bucket.dump().size).toBe(3)
    const again = await copyLocalBlobsToS3({ localRoot: root, local, remote, repo })
    expect(again).toMatchObject({ state: 'done', total: 3, copied: 0, skipped: 3 })
    // Disk blobs stay: the copy never removes anything.
    expect((await local.list()).length).toBe(3)
  })

  it('resumes after a failure: what was copied is skipped next time', async () => {
    const { root, local, bucket, repo, nameKey } = await setup()
    for (const s of ['a', 'b', 'c', 'd']) await local.put(Buffer.from(s))
    let puts = 0
    const flaky = s3BlobStore({
      objects: { ...bucket, put: async (k, b, l) => { if (++puts === 3) throw new Error('network'); return bucket.put(k, b, l) } },
      prefix: '',
      key: KEY,
      nameKey,
      stagingDir: join(root, 'staging'),
    })
    const first = await copyLocalBlobsToS3({ localRoot: root, local, remote: flaky, repo })
    expect(first).toMatchObject({ state: 'failed', copied: 2 })
    expect(first.error).toMatch(/network/)
    const second = await copyLocalBlobsToS3({ localRoot: root, local, remote: flaky, repo })
    expect(second).toMatchObject({ state: 'done', total: 4, copied: 2, skipped: 2 })
  })

  it('a plain (unsealed) disk blob is not copied in the clear: counted as failed, named', async () => {
    const { root, local, remote, repo } = await setup()
    await local.put(Buffer.from('sealed'))
    const plain = Buffer.from('plain bytes')
    const sha = sha256Hex(plain)
    await mkdir(dirname(blobPath(root, sha)), { recursive: true })
    await writeFile(blobPath(root, sha), plain)
    const r = await copyLocalBlobsToS3({ localRoot: root, local, remote, repo })
    expect(r).toMatchObject({ state: 'failed', copied: 1, failed: 1 })
    expect(r.error).toContain(sha)
    expect(await remote.has(sha)).toBe(false)
  })

  it('refuses to run without S3 configured', async () => {
    const root = await tmp()
    const local = diskBlobStore(root, KEY)
    const remote = s3BlobStore({ objects: memoryObjectStore(), prefix: '', key: KEY, nameKey: randomBytes(32), stagingDir: join(root, 'staging') })
    await expect(copyLocalBlobsToS3({ localRoot: root, local, remote, repo: memoryDriveStorageRepo() })).rejects.toThrow(/not configured/)
  })
})
