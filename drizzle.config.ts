import { defineConfig } from 'drizzle-kit'
import 'dotenv/config'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')

export default defineConfig({
  // The core's tables, plus the tables of official modules that live in the company schema (their
  // definitions ship in the module: plan/phase-module-repos.md R4), so drizzle-kit keeps seeing them.
  schema: ['./src/lib/server/db/schema.ts', './modules/recap/schema.ts'],
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL },
  verbose: true,
  strict: true,
})
