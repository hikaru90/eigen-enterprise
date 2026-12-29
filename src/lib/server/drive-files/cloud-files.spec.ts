import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { archiveBlobKey, archiveObjectNameKey, diskArchiveStore, objectArchiveStore } from '$lib/server/archive/store'
import { CloudFilesError, cloudFilesFromEnv, cloudObjectStore, FRESH_MS } from './cloud-files'
import { driveObjectNameKey, routedBlobStore, s3BlobStore } from './s3-store'
import { baseBlobStore } from './storage-config'
import { diskBlobStore, driveBlobKey, sha256Hex } from './storage'

/** Cloud's /api/files/v1 and a bucket that checks size and MD5, over real HTTP. */
const ENV = { TENANT_MASTER_KEY: 'spec-master-key' }
const TOKEN = 't'.repeat(40)
type Obj = { body: Buffer; at: number }
let root: string
let server: Server
let base: string
let objects: Map<string, Obj>
let uploads: number
let pageSize: number
let failNext: { sign: number[]; bucket: number[] }
let cutUpload: boolean
let damage: boolean

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cloud-files-'))
  objects = new Map()
  uploads = 0
  pageSize = 1000
  failNext = { sign: [], bucket: [] }
  cutUpload = damage = false
  server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const c of req) parts.push(c as Buffer)
    let body = Buffer.concat(parts)
    const url = new URL(req.url!, base)
    if (url.pathname === '/api/files/v1') {
      const status = failNext.sign.shift()
      const answer = (code: number, value: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      if (status) return answer(status, { error: 'said no' })
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return answer(401, { error: 'unauthorized' })
      const r = JSON.parse(body.toString()) as { op: string; area: string; name: string; after: string | null; size: number; md5: string }
      if (r.op === 'list') {
        const names = [...objects.keys()].filter((k) => k.startsWith(`${r.area}/`)).map((k) => k.slice(r.area.length + 1)).sort().filter((n) => r.after === null || n > r.after)
        return answer(200, { objects: names.slice(0, pageSize).map((name) => ({ name, size: 1, modifiedAt: new Date(objects.get(`${r.area}/${name}`)!.at).toISOString() })), more: names.length > pageSize })
      }
      if (r.op === 'delete') return objects.delete(`${r.area}/${r.name}`), answer(200, { ok: true })
      const q = r.op === 'put' ? `?size=${r.size}` : ''
      return answer(200, { method: r.op.toUpperCase(), url: `${base}/bucket/${r.area}/${r.name}${q}`, headers: r.op === 'put' ? { 'content-md5': Buffer.from(r.md5, 'hex').toString('base64') } : {}, expiresAt: 'x' })
    }
    const key = url.pathname.slice('/bucket/'.length)
    const status = failNext.bucket.shift()
    if (status) return res.writeHead(status).end('<Error><Code>SlowDown</Code></Error>')
    if (req.method === 'PUT') {
      if (cutUpload) return req.socket.destroy()
      if (damage) body = Buffer.concat([body.subarray(1), Buffer.from('x')])
      if (req.headers['content-length'] !== url.searchParams.get('size')) return res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>')
      if (createHash('md5').update(body).digest('base64') !== req.headers['content-md5']) return res.writeHead(400).end('<Error><Code>BadDigest</Code></Error>')
      uploads++
      objects.set(key, { body, at: Date.now() })
      return res.writeHead(200).end()
    }
    const o = objects.get(key)
    if (!o) return res.writeHead(404).end()
    res.writeHead(200, { 'last-modified': new Date(o.at).toUTCString() }).end(req.method === 'HEAD' ? undefined : o.body)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
  await rm(root, { recursive: true, force: true })
})

const staging = () => join(root, 'staging')
const objectStore = (area = 'drive') => cloudObjectStore({ config: { apiBase: base, token: TOKEN }, area, stagingDir: staging(), sleep: async () => undefined })
const blobs = (area = 'drive') => {
  const key = driveBlobKey(ENV)
  const remote = s3BlobStore({ objects: objectStore(area), prefix: '', key, nameKey: driveObjectNameKey(ENV), stagingDir: staging() })
  return routedBlobStore({ local: diskBlobStore(root, key), remote, readFirst: 'local' })
}
async function* chunks(b: Buffer, n = 65_536) {
  for (let i = 0; i < b.length; i += n) yield b.subarray(i, i + n)
}
const read = async (s: AsyncIterable<Uint8Array>) => {
  const parts: Uint8Array[] = []
  for await (const c of s) parts.push(c)
  return Buffer.concat(parts)
}

describe('cloudFilesFromEnv', () => {
  const domains = { EE_DOMAINS_API_BASE: 'https://cloud.example.com', EE_DOMAINS_TOKEN: TOKEN }
  it('absent = the disk, even with a domains credential (every existing company)', () => {
    expect(cloudFilesFromEnv({})).toBeNull()
    expect(cloudFilesFromEnv(domains)).toBeNull()
  })
  it('cloud needs the credential; anything else is refused', () => {
    expect(cloudFilesFromEnv({ ...domains, EE_FILE_STORAGE: 'cloud' })).toEqual({ apiBase: 'https://cloud.example.com', token: TOKEN })
    expect(() => cloudFilesFromEnv({ EE_FILE_STORAGE: 'cloud' })).toThrow(/EE_DOMAINS_API_BASE/)
    expect(() => cloudFilesFromEnv({ ...domains, EE_FILE_STORAGE: 's3' })).toThrow(/must be "cloud"/)
  })
  it('without it the store is the plain disk store: no request leaves the server', async () => {
    const never = (async () => { throw new Error('no network') }) as unknown as typeof fetch
    const store = baseBlobStore({ ...ENV, ...domains }, root, 'drive', never)
    const { sha256 } = await store.put(Buffer.from('on disk'))
    expect(Buffer.from(await store.get(sha256)).toString()).toBe('on disk')
    expect(await diskBlobStore(root, driveBlobKey(ENV)).has(sha256)).toBe(true)
  })
})

describe('files with the hosting', () => {
  it('put and get; the bucket holds neither the text nor its hash, the disk nothing', async () => {
    const text = Buffer.from('the secret plan')
    const { sha256 } = await blobs().put(text)
    expect(Buffer.from(await blobs().get(sha256))).toEqual(text)
    const [[key, o]] = [...objects]
    expect(key).toMatch(/^drive\/[0-9a-f]{64}$/)
    expect(key).not.toContain(sha256)
    expect(o!.body.includes(text)).toBe(false)
    expect(existsSync(join(root, 'blobs'))).toBe(false)
  })

  it('a large streamed upload arrives whole, streams back, and leaves no temporary file', async () => {
    const big = randomBytes(9 * 1024 * 1024 + 17)
    const staged = await blobs().stage(chunks(big))
    expect(await staged.commit()).toEqual({ created: true })
    expect(sha256Hex(await read(blobs().stream(staged.sha256)))).toBe(sha256Hex(big))
    expect(await readdir(staging())).toEqual([])
  })

  it('a damaged, cut or refused upload fails, stores nothing anywhere and cleans up', async () => {
    for (const set of [() => (damage = true), () => (cutUpload = true), () => (failNext.sign = [409])]) {
      damage = cutUpload = false
      set()
      const staged = await blobs().stage(chunks(randomBytes(200_000)))
      failNext.sign = failNext.sign.length ? [409] : []
      await expect(staged.commit()).rejects.toThrow(CloudFilesError)
      await staged.discard()
      failNext.sign = []
      expect(objects.size).toBe(0)
      expect(existsSync(join(root, 'blobs'))).toBe(false)
      expect(await readdir(staging())).toEqual([])
    }
  })

  it('a passing failure is tried again; a clear refusal is not, and keeps its words', async () => {
    failNext = { sign: [502, 503], bucket: [503] }
    const { sha256 } = await blobs().put(Buffer.from('eventually'))
    expect(await blobs().has(sha256)).toBe(true)
    failNext.sign = [409]
    await expect(objectStore().head(`drive/${'a'.repeat(64)}`)).rejects.toThrow(/HTTP 409: said no/)
    expect(failNext.sign).toEqual([])
  })

  it('an outage is an error, never "there is no such file"', async () => {
    failNext.bucket = [500, 500, 500]
    await expect(blobs().has('a'.repeat(64))).rejects.toThrow(/refused a look-up \(HTTP 500/)
  })

  it('errors name neither the token nor the signed address', async () => {
    cutUpload = true
    const err = (await blobs().put(Buffer.from('x')).catch((e: unknown) => e)) as Error
    expect(`${err.message}`).not.toContain(TOKEN)
    expect(`${err.message}`).not.toContain(base)
  })

  it('the same bytes again: a fresh object is kept, an old one is written again so the sweep leaves it', async () => {
    const { sha256 } = await blobs().put(Buffer.from('twice'))
    await blobs().put(Buffer.from('twice'))
    expect(uploads).toBe(1)
    const o = [...objects.values()][0]!
    o.at = Date.now() - 2 * 60 * 60 * 1000
    await blobs().put(Buffer.from('twice'))
    expect(uploads).toBe(2)
    expect(await blobs().removeIfOlderThan(sha256, new Date(Date.now() - 60 * 60 * 1000))).toBe(false)
    expect(FRESH_MS).toBeLessThan(60 * 60 * 1000)
  })

  it('lists over several pages and removes', async () => {
    pageSize = 2
    const shas: string[] = []
    for (let i = 0; i < 5; i++) shas.push((await blobs().put(Buffer.from(`file ${i}`))).sha256)
    expect((await blobs().list()).map((b) => b.sha256).sort()).toEqual([...shas].sort())
    await blobs().remove(shas[0]!)
    expect(await blobs().has(shas[0]!)).toBe(false)
    expect((await blobs().list()).length).toBe(4)
  })

  it('what was on the disk before stays there and stays readable', async () => {
    const { sha256 } = await diskBlobStore(root, driveBlobKey(ENV)).put(Buffer.from('early'))
    expect(Buffer.from(await blobs().get(sha256)).toString()).toBe('early')
    expect(objects.size).toBe(0)
  })

  it('areas are apart', async () => {
    const { sha256 } = await blobs('profile').put(Buffer.from('face'))
    expect([...objects.keys()][0]).toMatch(/^profile\//)
    expect(await blobs('company').has(sha256)).toBe(false)
  })
})

describe('the archive with the hosting', () => {
  const archive = () => objectArchiveStore(objectStore('archive'), diskArchiveStore(root, archiveBlobKey(ENV)), archiveBlobKey(ENV), archiveObjectNameKey(ENV))
  it('stores once, reads back, still reads the disk, and a changed document does not open', async () => {
    const doc = Buffer.from('Rechnung 42')
    expect(await archive().put(doc)).toEqual({ sha256: sha256Hex(doc), size: doc.length, existed: false })
    expect((await archive().put(doc)).existed).toBe(true)
    expect(uploads).toBe(1)
    expect(await archive().get(sha256Hex(doc))).toEqual(doc)
    const early = await diskArchiveStore(root, archiveBlobKey(ENV)).put(Buffer.from('early'))
    expect((await archive().get(early.sha256)).toString()).toBe('early')
    const o = objects.values().next().value!
    o.body[o.body.length - 20]! ^= 0xff
    await expect(archive().get(sha256Hex(doc))).rejects.toThrow(/does not open/)
    await expect(archive().get('b'.repeat(64))).rejects.toThrow(/is not in the file storage/)
  })
})
