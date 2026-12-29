import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, openAsBlob } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { readDomainsConfig, type DomainsConfig } from '$lib/server/domains/config'
import type { ObjectStore } from './s3-store'

/**
 * Company files in the hosting's bucket (feature `fileStorage`, new hosted companies only). This server never holds
 * an S3 key: for every object it asks the control plane (`POST <EE_DOMAINS_API_BASE>/api/files/v1`, the per-box
 * token) for one signed request and sends the bytes straight to the bucket. What travels is already sealed
 * (storage.ts / archive/store.ts) and the names are encrypted, so neither side can read a file or its name.
 *
 * A failing control plane or bucket fails the read or the upload. Nothing ever lands on the disk instead.
 */

export const FILE_STORAGE_ENV = 'EE_FILE_STORAGE'

/** The control plane to ask, or null: files are on this server's disk. Anything unclear throws. */
export function cloudFilesFromEnv(env: Record<string, string | undefined>): DomainsConfig | null {
  const mode = env[FILE_STORAGE_ENV]?.trim() ?? ''
  if (mode === '') return null
  if (mode !== 'cloud') throw new Error(`${FILE_STORAGE_ENV} must be "cloud" or not set (got "${mode}").`)
  const config = readDomainsConfig(env)
  if (!config) throw new Error(`${FILE_STORAGE_ENV}=cloud needs EE_DOMAINS_API_BASE and EE_DOMAINS_TOKEN: without them this server cannot reach its files.`)
  return config
}

export class CloudFilesError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'CloudFilesError'
  }
}

const signedSchema = z.object({ method: z.enum(['GET', 'HEAD', 'PUT']), url: z.url(), headers: z.record(z.string(), z.string()) })
const deletedSchema = z.object({ ok: z.literal(true) })
const listSchema = z.object({ objects: z.array(z.object({ name: z.string().regex(/^[0-9a-f]{64}$/), modifiedAt: z.iso.datetime() })), more: z.boolean() })

/**
 * An object written this recently counts as refreshed. Older ones are uploaded again (same bytes, same name), which
 * renews their time: Drive's blob sweep only takes what was untouched for an hour, so this must stay well below it.
 */
export const FRESH_MS = 15 * 60 * 1000
const RETRY_DELAYS_MS = [300, 1500]
const SIGN_TIMEOUT_MS = 20_000

export type CloudObjectsDeps = {
  config: DomainsConfig
  /** The area at the control plane: 'drive', 'profile', 'archive', … */
  area: string
  /** Where an upload is collected while its checksum is taken (sealed bytes only). */
  stagingDir: string
  fetch?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const passing = (status: number) => status === 429 || status >= 500

export function cloudObjectStore(deps: CloudObjectsDeps): ObjectStore {
  const send = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  // s3BlobStore names objects `drive/<64 hex>`; the control plane takes the 64 hex and builds the rest itself.
  const nameOf = (key: string) => {
    const name = key.slice(key.lastIndexOf('/') + 1)
    if (!/^[0-9a-f]{64}$/.test(name)) throw new Error(`not a company file name: ${key}`)
    return name
  }

  /** Every operation here may run twice (names are content-addressed), so a passing failure is tried again. */
  async function attempt(what: string, run: () => Promise<Response>): Promise<Response> {
    for (let i = 0; ; i++) {
      const delay = RETRY_DELAYS_MS[i]
      try {
        const res = await run()
        if (!passing(res.status) || delay === undefined) return res
        await res.body?.cancel()
      } catch (err) {
        // An answer, not a lost connection: asking again changes nothing.
        if (err instanceof CloudFilesError) throw err
        if (delay === undefined) throw new CloudFilesError(`The file storage could not be reached (${what}).`, { cause: err })
      }
      await sleep(delay)
    }
  }

  async function ask<T>(schema: z.ZodType<T>, body: { op: string } & Record<string, unknown>): Promise<T> {
    const res = await attempt(`asking for ${body.op}`, () =>
      send(`${deps.config.apiBase}/api/files/v1`, {
        method: 'POST',
        headers: { authorization: `Bearer ${deps.config.token}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...body, area: deps.area }),
        signal: AbortSignal.timeout(SIGN_TIMEOUT_MS),
      }),
    )
    const answer = (await res.json().catch(() => null)) as unknown
    if (!res.ok) {
      const said = (answer as { error?: unknown } | null)?.error
      throw new CloudFilesError(`The hosting refused a file request (${body.op}, HTTP ${res.status}${typeof said === 'string' ? `: ${said}` : ''}).`)
    }
    const parsed = schema.safeParse(answer)
    if (!parsed.success) throw new CloudFilesError(`The hosting sent an unexpected answer to a file request (${body.op}).`)
    return parsed.data
  }

  /** Signs anew on every attempt: a signed address runs out after minutes. */
  const transfer = (op: 'get' | 'head' | 'put', name: string, extra: Record<string, unknown> = {}, body?: Blob) =>
    attempt(op, async () => {
      const signed = await ask(signedSchema, { op, name, ...extra })
      return send(signed.url, { method: signed.method, headers: signed.headers, ...(body ? { body } : {}) })
    })

  /** The bucket's own error code (its XML), never the signed address. */
  async function refused(op: string, res: Response): Promise<CloudFilesError> {
    const code = /<Code>([A-Za-z0-9]{1,64})<\/Code>/.exec(await res.text().catch(() => ''))?.[1]
    return new CloudFilesError(`The file storage refused ${op} (HTTP ${res.status}${code ? `, ${code}` : ''}).`)
  }

  async function upload(key: string, body: Blob, md5: string): Promise<void> {
    const res = await transfer('put', nameOf(key), { size: body.size, md5 }, body)
    if (!res.ok) throw await refused('an upload', res)
    await res.body?.cancel()
  }

  const head: ObjectStore['head'] = async (key) => {
    const res = await transfer('head', nameOf(key))
    if (res.status === 404) return null
    if (!res.ok) throw await refused('a look-up', res)
    const modified = Date.parse(res.headers.get('last-modified') ?? '')
    if (Number.isNaN(modified)) throw new CloudFilesError('The file storage did not say when a file was stored.')
    return { modifiedAt: new Date(modified) }
  }

  return {
    async put(key, body, length) {
      if (Buffer.isBuffer(body)) {
        if (body.length !== length) throw new Error(`put: ${body.length} bytes, ${length} announced`)
        return upload(key, new Blob([new Uint8Array(body)]), createHash('md5').update(body).digest('hex'))
      }
      // The signature names the checksum, so the bytes are collected first. ".part": the stale staging sweep takes leftovers.
      await mkdir(deps.stagingDir, { recursive: true })
      const path = join(deps.stagingDir, `${randomUUID()}.part`)
      const md5 = createHash('md5')
      let size = 0
      try {
        await pipeline(
          body,
          async function* (src: AsyncIterable<Uint8Array>) {
            for await (const chunk of src) {
              md5.update(chunk)
              size += chunk.byteLength
              yield chunk
            }
          },
          createWriteStream(path, { flags: 'wx', mode: 0o600 }),
        )
        if (size !== length) throw new Error(`put: ${size} bytes, ${length} announced`)
        await upload(key, await openAsBlob(path), md5.digest('hex'))
      } finally {
        await rm(path, { force: true })
      }
    },
    async get(key) {
      const res = await transfer('get', nameOf(key))
      if (res.status === 404) {
        await res.body?.cancel()
        return null
      }
      if (!res.ok) throw await refused('a download', res)
      if (!res.body) throw new CloudFilesError('The file storage sent no bytes for a file.')
      return res.body as unknown as AsyncIterable<Uint8Array>
    },
    head,
    async touch(key) {
      const seen = await head(key)
      return seen !== null && now() - seen.modifiedAt.getTime() < FRESH_MS
    },
    async delete(key) {
      await ask(deletedSchema, { op: 'delete', name: nameOf(key) })
    },
    async *list(prefix) {
      let after: string | null = null
      for (;;) {
        const page: z.infer<typeof listSchema> = await ask(listSchema, { op: 'list', after })
        for (const o of page.objects) yield { key: `${prefix}${o.name}`, modifiedAt: new Date(o.modifiedAt) }
        if (!page.more) return
        const last = page.objects.at(-1)
        if (!last) throw new CloudFilesError('The hosting said there are more files but listed none.')
        after = last.name
      }
    },
  }
}
