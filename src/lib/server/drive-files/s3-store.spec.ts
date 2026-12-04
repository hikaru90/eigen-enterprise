import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3'
import {
  awsObjectStore,
  driveObjectNameKey,
  memoryObjectStore,
  objectNameOf,
  routedBlobStore,
  s3BlobStore,
  shaOfObjectName,
  type ObjectStore,
} from './s3-store'
import { diskBlobStore, isSealed, openSealedBlob, sha256Hex } from './storage'

const KEY = randomBytes(32)
const NAME_KEY = randomBytes(32)
const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})
async function tmp() {
  const d = await mkdtemp(join(tmpdir(), 'ee-s3-store-'))
  dirs.push(d)
  return d
}
async function collect(it: AsyncIterable<Uint8Array>) {
  const parts: Buffer[] = []
  for await (const c of it) parts.push(Buffer.from(c))
  return Buffer.concat(parts)
}
async function* chunks(bytes: Buffer, size = 7) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size)
}

async function s3Store(objects: ObjectStore = memoryObjectStore()) {
  const staging = await tmp()
  return { objects, blobs: s3BlobStore({ objects, prefix: 'acme/', key: KEY, nameKey: NAME_KEY, stagingDir: staging }) }
}

describe('object names', () => {
  it('are opaque, deterministic and reversible (no sha, no file name in the key)', () => {
    const sha = sha256Hex(Buffer.from('hello'))
    const name = objectNameOf(NAME_KEY, sha)
    expect(name).toMatch(/^[0-9a-f]{64}$/)
    expect(name).not.toBe(sha)
    expect(objectNameOf(NAME_KEY, sha)).toBe(name)
    expect(shaOfObjectName(NAME_KEY, name)).toBe(sha)
    expect(objectNameOf(randomBytes(32), sha)).not.toBe(name)
  })
  it('the name key comes from TENANT_MASTER_KEY and fails loud without it', () => {
    expect(driveObjectNameKey({ TENANT_MASTER_KEY: 'm' })).toHaveLength(32)
    expect(driveObjectNameKey({ TENANT_MASTER_KEY: 'm' }).equals(driveObjectNameKey({ TENANT_MASTER_KEY: 'n' }))).toBe(false)
    expect(() => driveObjectNameKey({})).toThrow(/TENANT_MASTER_KEY/)
  })
})

describe('s3BlobStore', () => {
  it('put stores the sealed envelope under the prefix and an opaque name; get and stream unseal it', async () => {
    const { objects, blobs } = await s3Store()
    const bytes = randomBytes(5000)
    const r = await blobs.put(bytes)
    expect(r).toEqual({ sha256: sha256Hex(bytes), size: 5000, created: true })
    const keys = [...(objects as ReturnType<typeof memoryObjectStore>).dump().keys()]
    expect(keys).toEqual([`acme/drive/${objectNameOf(NAME_KEY, r.sha256)}`])
    const stored = (objects as ReturnType<typeof memoryObjectStore>).dump().get(keys[0]!)!.body
    expect(isSealed(stored)).toBe(true)
    expect(stored.includes(bytes.subarray(0, 64))).toBe(false)
    expect(openSealedBlob(KEY, r.sha256, stored).equals(bytes)).toBe(true)
    expect(Buffer.from(await blobs.get(r.sha256)).equals(bytes)).toBe(true)
    expect((await collect(blobs.stream(r.sha256))).equals(bytes)).toBe(true)
    expect(await blobs.has(r.sha256)).toBe(true)
  })

  it('a second put of the same bytes refreshes instead of rewriting', async () => {
    const { blobs } = await s3Store()
    const bytes = Buffer.from('same')
    await blobs.put(bytes)
    expect((await blobs.put(bytes)).created).toBe(false)
  })

  it('list returns shas with times; remove and removeIfOlderThan delete', async () => {
    const { blobs } = await s3Store()
    const a = await blobs.put(Buffer.from('a'))
    const b = await blobs.put(Buffer.from('b'))
    const listed = await blobs.list()
    expect(listed.map((x) => x.sha256).sort()).toEqual([a.sha256, b.sha256].sort())
    expect(await blobs.removeIfOlderThan(a.sha256, new Date(0))).toBe(false)
    expect(await blobs.removeIfOlderThan(a.sha256, new Date(Date.now() + 60_000))).toBe(true)
    expect(await blobs.has(a.sha256)).toBe(false)
    await blobs.remove(b.sha256)
    expect(await blobs.list()).toEqual([])
  })

  it('a missing blob fails loud', async () => {
    const { blobs } = await s3Store()
    const sha = sha256Hex(Buffer.from('nope'))
    await expect(blobs.get(sha)).rejects.toThrow(/not in the S3 bucket/)
    await expect(collect(blobs.stream(sha))).rejects.toThrow(/not in the S3 bucket/)
  })

  it('a changed object fails to open', async () => {
    const mem = memoryObjectStore()
    const { blobs } = await s3Store(mem)
    const r = await blobs.put(randomBytes(100))
    const k = [...mem.dump().keys()][0]!
    const body = mem.dump().get(k)!.body
    body[body.length - 20] ^= 1
    await expect(blobs.get(r.sha256)).rejects.toThrow(/does not open/)
    await expect(collect(blobs.stream(r.sha256))).rejects.toThrow(/does not open/)
  })

  it('stage streams into the bucket on commit, sealed, and leaves nothing staged', async () => {
    const mem = memoryObjectStore()
    const { blobs } = await s3Store(mem)
    const bytes = randomBytes(300_000)
    const staged = await blobs.stage(chunks(bytes, 64 * 1024))
    expect(staged.sha256).toBe(sha256Hex(bytes))
    expect(mem.dump().size).toBe(0)
    expect(await staged.commit()).toEqual({ created: true })
    expect(Buffer.from(await blobs.get(staged.sha256)).equals(bytes)).toBe(true)
    const again = await blobs.stage(chunks(bytes, 64 * 1024))
    expect(await again.commit()).toEqual({ created: false })
  })

  it('a failing bucket write fails the put and the commit loud (no silent local write)', async () => {
    const mem = memoryObjectStore()
    const failing: ObjectStore = { ...mem, put: async () => { throw new Error('S3 PutObject failed: AccessDenied') } }
    const { blobs } = await s3Store(failing)
    await expect(blobs.put(Buffer.from('x'))).rejects.toThrow(/AccessDenied/)
    const staged = await blobs.stage(chunks(Buffer.from('y')))
    await expect(staged.commit()).rejects.toThrow(/AccessDenied/)
  })
})

describe('routedBlobStore (S3 on, local blobs still being copied)', () => {
  it('writes go to S3 only; reads find blobs in either; remove clears both', async () => {
    const local = diskBlobStore(await tmp(), KEY)
    const { blobs: remote } = await s3Store()
    const old = await local.put(Buffer.from('old local file'))
    const routed = routedBlobStore({ local, remote })
    const fresh = await routed.put(Buffer.from('new file'))
    expect(await local.has(fresh.sha256)).toBe(false)
    expect(await remote.has(fresh.sha256)).toBe(true)
    expect(Buffer.from(await routed.get(old.sha256)).toString()).toBe('old local file')
    expect((await collect(routed.stream(old.sha256))).toString()).toBe('old local file')
    expect(Buffer.from(await routed.get(fresh.sha256)).toString()).toBe('new file')
    expect(await routed.has(old.sha256)).toBe(true)
    expect((await routed.list()).map((b) => b.sha256).sort()).toEqual([old.sha256, fresh.sha256].sort())
    const staged = await routed.stage(chunks(Buffer.from('staged')))
    await staged.commit()
    expect(await remote.has(staged.sha256)).toBe(true)
    expect(await local.has(staged.sha256)).toBe(false)
    await remote.put(Buffer.from('old local file'))
    await routed.remove(old.sha256)
    expect(await local.has(old.sha256)).toBe(false)
    expect(await remote.has(old.sha256)).toBe(false)
  })

  it('an S3 write failure is not caught by a local write', async () => {
    const localDir = await tmp()
    const local = diskBlobStore(localDir, KEY)
    const failing: ObjectStore = { ...memoryObjectStore(), put: async () => { throw new Error('S3 down') } }
    const { blobs: remote } = await s3Store(failing)
    const routed = routedBlobStore({ local, remote })
    await expect(routed.put(Buffer.from('z'))).rejects.toThrow(/S3 down/)
    expect(await local.list()).toEqual([])
  })
})

describe('awsObjectStore (the SDK adapter, against a mocked client)', () => {
  type Sent = { name: string; input: Record<string, unknown> }
  function client(answer: (c: Sent) => unknown) {
    const sent: Sent[] = []
    return {
      sent,
      send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
        const c = { name: cmd.constructor.name, input: cmd.input }
        sent.push(c)
        return answer(c)
      },
    }
  }
  const notFound = () => Object.assign(new Error('not found'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } })

  it('put sends PutObject with the length; get streams the body; missing is null', async () => {
    const c = client((s) => {
      if (s.name === 'GetObjectCommand') {
        if (s.input.Key === 'gone') throw Object.assign(new Error('x'), { name: 'NoSuchKey' })
        return { Body: Readable.from([Buffer.from('ab'), Buffer.from('c')]) }
      }
      return {}
    })
    const store = awsObjectStore(c as never, 'bkt')
    await store.put('k1', Buffer.from('abc'), 3)
    expect(c.sent[0]).toMatchObject({ name: PutObjectCommand.name, input: { Bucket: 'bkt', Key: 'k1', ContentLength: 3 } })
    expect((await collect((await store.get('k1'))!)).toString()).toBe('abc')
    expect(c.sent[1]).toMatchObject({ name: GetObjectCommand.name, input: { Bucket: 'bkt', Key: 'k1' } })
    expect(await store.get('gone')).toBeNull()
  })

  it('head, touch (copy onto itself), delete and list', async () => {
    const at = new Date('2026-12-01T00:00:00Z')
    const c = client((s) => {
      if (s.name === 'HeadObjectCommand') {
        if (s.input.Key === 'missing') throw notFound()
        return { LastModified: at }
      }
      if (s.name === 'CopyObjectCommand' && s.input.Key === 'missing') throw Object.assign(new Error('x'), { name: 'NoSuchKey' })
      if (s.name === 'ListObjectsV2Command') {
        return s.input.ContinuationToken
          ? { Contents: [{ Key: 'p/b', LastModified: at }], IsTruncated: false }
          : { Contents: [{ Key: 'p/a', LastModified: at }], IsTruncated: true, NextContinuationToken: 't' }
      }
      return {}
    })
    const store = awsObjectStore(c as never, 'bkt')
    expect(await store.head('k')).toEqual({ modifiedAt: at })
    expect(await store.head('missing')).toBeNull()
    expect(await store.touch('k')).toBe(true)
    expect(c.sent.find((s) => s.name === CopyObjectCommand.name)!.input).toMatchObject({ Bucket: 'bkt', Key: 'k', CopySource: 'bkt/k', MetadataDirective: 'REPLACE' })
    expect(await store.touch('missing')).toBe(false)
    await store.delete('k')
    expect(c.sent.some((s) => s.name === DeleteObjectCommand.name)).toBe(true)
    const listed: string[] = []
    for await (const o of store.list('p/')) listed.push(o.key)
    expect(listed).toEqual(['p/a', 'p/b'])
    expect(c.sent.filter((s) => s.name === ListObjectsV2Command.name)[0]!.input).toMatchObject({ Bucket: 'bkt', Prefix: 'p/' })
    expect(HeadObjectCommand.name).toBe('HeadObjectCommand')
  })

  it('other errors surface as they are', async () => {
    const c = client(() => { throw Object.assign(new Error('Access Denied'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } }) })
    const store = awsObjectStore(c as never, 'bkt')
    await expect(store.head('k')).rejects.toThrow(/Access Denied/)
    await expect(store.get('k')).rejects.toThrow(/Access Denied/)
  })
})
