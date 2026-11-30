// Types for the parts of scripts/check-migrations.mjs that TypeScript code imports
// (src/lib/module-host/migrations.ts runs module migrations with the same rules as scripts/migrate.mjs).
// With this file, svelte-check reads these declarations instead of type-checking the plain-JS script.

/** The file's marker: 'contract', 'no-transaction' or null; throws on a malformed `-- ee:` first line. */
export function migrationMarker(sql: string): 'contract' | 'no-transaction' | null

/** How a migration file runs: drizzle breakpoint chunks in one transaction, or single statements outside one. */
export function planMigration(
  sql: string,
  tag: string,
): { mode: 'transaction' | 'no-transaction'; statements: string[] }
