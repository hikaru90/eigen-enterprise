import { request, type IncomingMessage } from 'node:http'
import { controlSocketPath, SubstrateError, SubstrateUnavailableError } from './client'

/**
 * A website app's own database as plain SQL, streamed from ee
 * (`GET /v1/apps/database`, ee/src/app-database.ts) for the company export.
 * null = the app has no database (its contract declares no postgres). A dump
 * that ee cut off half-way throws at the end of the stream, never a short file.
 */
export async function openAppDatabaseDump(workload: string, socketPath = controlSocketPath()): Promise<AsyncIterable<Uint8Array> | null> {
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request({ socketPath, method: 'GET', path: `/v1/apps/database?${new URLSearchParams({ workload })}` }, resolve)
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED' || err.code === 'EACCES') reject(new SubstrateUnavailableError(err.code))
      else reject(err)
    })
    req.end()
  })
  const status = res.statusCode ?? 500
  if (status >= 400) {
    let raw = ''
    for await (const d of res) raw += String(d)
    let problem: { type?: string; detail?: string } | null = null
    try {
      problem = JSON.parse(raw)
    } catch {
      // not JSON: reported below with the raw text
    }
    if (status === 404 && problem?.type === 'urn:ee:no_database') return null
    throw new SubstrateError(status, problem?.detail ?? `ee answered HTTP ${status}: ${raw.slice(0, 200)}`, problem?.type ?? null, problem)
  }
  return (async function* () {
    try {
      for await (const chunk of res) yield chunk as Uint8Array
    } catch (err) {
      throw new Error(`the database dump of ${workload} was cut off: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
    if (!res.complete) throw new Error(`the database dump of ${workload} was cut off before it ended`)
  })()
}
