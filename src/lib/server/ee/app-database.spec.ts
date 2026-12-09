import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openAppDatabaseDump } from './app-database'

let server: Server | null = null
let dir: string | null = null
afterEach(async () => {
  await new Promise((r) => (server ? server.close(r) : r(null)))
  if (dir) await rm(dir, { recursive: true, force: true })
  server = dir = null
})

async function ee(answer: (res: ServerResponse, workload: string | null) => void): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), 'ee-appdb-'))
  const socket = join(dir, 'ee.sock')
  server = createServer((req, res) => answer(res, new URL(req.url!, 'http://ee').searchParams.get('workload')))
  await new Promise<void>((r) => server!.listen(socket, r))
  return socket
}

async function text(chunks: AsyncIterable<Uint8Array>): Promise<string> {
  let s = ''
  for await (const c of chunks) s += Buffer.from(c).toString('utf8')
  return s
}

describe('openAppDatabaseDump', () => {
  it('streams the dump ee sends', async () => {
    const socket = await ee((res, w) => {
      res.writeHead(200, { 'content-type': 'application/sql' })
      res.write(`-- ${w}\n`)
      res.end('CREATE TABLE orders ();\n')
    })
    expect(await text((await openAppDatabaseDump('shop', socket))!)).toBe('-- shop\nCREATE TABLE orders ();\n')
  })

  it('is null for an app without a database, and throws on any other refusal', async () => {
    const none = await ee((res) => {
      res.writeHead(404, { 'content-type': 'application/problem+json' })
      res.end(JSON.stringify({ type: 'urn:ee:no_database', detail: 'no database' }))
    })
    expect(await openAppDatabaseDump('landing', none)).toBeNull()
    await new Promise((r) => server!.close(r))
    server = null
    const refused = await ee((res) => {
      res.writeHead(403, { 'content-type': 'application/problem+json' })
      res.end(JSON.stringify({ type: 'urn:ee:error', detail: 'os is a system workload' }))
    })
    await expect(openAppDatabaseDump('os', refused)).rejects.toThrow('os is a system workload')
  })

  it('throws when ee cuts the dump off half-way', async () => {
    const socket = await ee((res) => {
      res.writeHead(200, { 'content-type': 'application/sql' })
      res.write('CREATE TABLE')
      setTimeout(() => res.destroy(), 10)
    })
    await expect(text((await openAppDatabaseDump('shop', socket))!)).rejects.toThrow(/cut off/)
  })
})
