import { defineConfig } from 'drizzle-kit'
import 'dotenv/config'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')

export default defineConfig({
  // The core's tables. Recap's 0234 tables (recap_*) belong to the recap module, which left for its
  // own repo (hikaru90/ee-mod-recap, modules.lock.json; plan/phase-module-repos.md R4): their
  // definition ships there, the module host adopts them into mod_recap, and drizzle-kit leaves them
  // alone (never proposes to drop them as unknown).
  schema: ['./src/lib/server/db/schema.ts'],
  tablesFilter: ['!recap_*'],
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL },
  verbose: true,
  strict: true,
})
