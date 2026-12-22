import './load-env.mjs'
import postgres from 'postgres'
import { ensureAgeGraphGrants, transferGraphOwnership, quoteIdent } from './age-graph-grants.mjs'
import { getDatabaseUrl } from './db-urls.mjs'

const urlString = getDatabaseUrl()
const appPassword = process.env.EIGEN_APP_DB_PASSWORD?.trim() || 'eigen_app'
const escapedPassword = appPassword.replace(/'/g, "''")

const ageGraph = process.env.AGE_GRAPH_NAME?.trim()
if (!ageGraph) {
  console.error('[eigen] ensure-app-role failed: AGE_GRAPH_NAME is required and must be non-empty.')
  console.error('[eigen] Set AGE_GRAPH_NAME in your environment or .env file.')
  process.exit(1)
}

const sql = postgres(urlString, { max: 1 })

try {
  // Password is set on first deploy only (IF NOT EXISTS). If the role already exists
  // from a previous deploy or the Postgres init script, the password is not updated.
  // To rotate the eigen_app password, drop the role and re-run the entrypoint.
  await sql.unsafe(`
		DO $$
		BEGIN
			IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'eigen_app') THEN
				CREATE ROLE eigen_app LOGIN PASSWORD '${escapedPassword}';
			END IF;
		END
		$$;
	`)

  const [{ name: dbName }] = await sql`SELECT current_database() AS name`
  const [{ owner }] = await sql`SELECT current_user AS owner`

  await sql.unsafe(`GRANT CONNECT ON DATABASE ${quoteIdent(dbName)} TO eigen_app`)
  await sql.unsafe(`GRANT USAGE ON SCHEMA public TO eigen_app`)
  await ensureAgeGraphGrants(sql, { owner, ageGraph })
  await transferGraphOwnership(sql, { graphSchema: ageGraph, appRole: 'eigen_app' })
  await sql.unsafe(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO eigen_app`,
  )
  // The ledger is append-only (GoBD, plan/phase-business-ledger.md C1): the blanket grant above
  // must not hand the app UPDATE/DELETE on it again.
  const [{ ledger }] = await sql`SELECT to_regclass('public.ledger_events') IS NOT NULL AS ledger`
  if (ledger) {
    await sql.unsafe(`REVOKE UPDATE, DELETE, TRUNCATE ON public.ledger_events FROM eigen_app`)
  }
  // The archive (migration 0300) likewise: bytes, metadata versions, renditions and links are
  // append-only; documents, holds and counters may change but never be deleted.
  const [{ archive }] = await sql`SELECT to_regclass('public.archive_documents') IS NOT NULL AS archive`
  if (archive) {
    await sql.unsafe(
      `REVOKE UPDATE, DELETE, TRUNCATE ON public.archive_blobs, public.archive_metadata_versions, public.archive_renditions, public.archive_links FROM eigen_app`,
    )
    await sql.unsafe(`REVOKE DELETE, TRUNCATE ON public.archive_documents, public.archive_holds, public.archive_counters FROM eigen_app`)
  }
  // Invoices (migration 0303): payments are append-only, number counters are never deleted.
  const [{ invoices }] = await sql`SELECT to_regclass('public.invoice_payments') IS NOT NULL AS invoices`
  if (invoices) {
    await sql.unsafe(`REVOKE UPDATE, DELETE, TRUNCATE ON public.invoice_payments FROM eigen_app`)
    await sql.unsafe(`REVOKE DELETE, TRUNCATE ON public.invoice_counters FROM eigen_app`)
  }
  await sql.unsafe(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO eigen_app`)
  await sql.unsafe(`
		ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdent(owner)} IN SCHEMA public
		  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO eigen_app
	`)
  await sql.unsafe(`
		ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdent(owner)} IN SCHEMA public
		  GRANT USAGE, SELECT ON SEQUENCES TO eigen_app
	`)
  await sql.unsafe(`GRANT ${quoteIdent('eigen_app')} TO ${quoteIdent(owner)}`)
  // agtype for Apache AGE cypher() result columns; SET ROLE must not drop ag_catalog from path.
  // public precedes ag_catalog so unqualified DDL targets public.
  await sql.unsafe(`ALTER ROLE eigen_app SET search_path TO public, ag_catalog, "$user"`)

  console.log(`[eigen] eigen_app role ensured (RLS + Apache AGE graph grants on ${ageGraph}).`)
} catch (err) {
  const message = err instanceof Error ? err.message : String(err)
  console.error(`[eigen] ensure-app-role failed: ${message}`)
  console.error(
    '[eigen] Check that DATABASE_URL is correct, the database is accessible, and AGE_GRAPH_NAME is set.',
  )
  process.exit(1)
} finally {
  await sql.end()
}
