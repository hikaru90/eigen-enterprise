import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import postgres from 'postgres'

/**
 * A throwaway Postgres server for one lane of attempts: the image of the local test database
 * (`npm run db:up` builds it), its data in memory, a port only this machine reaches. Not a database on
 * the shared test server: the modules' roles belong to the whole server and allow two app processes at
 * once, so attempts at the same time would fail, and would disturb whoever else is testing.
 */
const docker = (...args: string[]) => promisify(execFile)('docker', args, { encoding: 'utf8' })

const IMAGE = 'eigenenterprise-db'
const START_WITHIN_MS = 60_000

export async function removeOwnPostgres(name: string): Promise<void> {
  await docker('rm', '--force', '--volumes', name)
}

/** Starts the server and answers with its address. The caller removes it, also when this throws. */
export async function startOwnPostgres(name: string): Promise<string> {
  await docker('image', 'inspect', IMAGE).catch(() => {
    throw new Error(`the Docker image ${IMAGE} is missing (or Docker is not running): npm run db:up builds it`)
  })
  // The server settings are docker-compose.yaml's; what is written does not have to survive a crash.
  await docker(
    'run', '--detach', '--name', name, '--label', 'ee-eval-bench', '--publish', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql/data', '--shm-size', '256m',
    '--env', 'POSTGRES_USER=eigen', '--env', 'POSTGRES_PASSWORD=eigen', '--env', 'POSTGRES_DB=eigen', IMAGE, 'postgres',
    ...['shared_preload_libraries=age,pg_cron,pg_net', 'cron.database_name=eigen', 'pg_net.database_name=eigen', 'max_connections=300', 'fsync=off', 'synchronous_commit=off', 'full_page_writes=off'].flatMap((s) => ['-c', s]),
  )
  const { stdout } = await docker('port', name, '5432/tcp')
  const url = `postgres://eigen:eigen@127.0.0.1:${stdout.trim().split(':').at(-1)}/eigen`
  const until = Date.now() + START_WITHIN_MS
  for (;;) {
    const sql = postgres(url, { max: 1, connect_timeout: 2, onnotice: () => {} })
    try {
      await sql`select 1`
      return url
    } catch (err) {
      if (Date.now() > until) throw new Error(`the attempts' own Postgres did not start: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
      await new Promise((r) => setTimeout(r, 300))
    } finally {
      await sql.end({ timeout: 1 })
    }
  }
}
