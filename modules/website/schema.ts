import { sql } from 'drizzle-orm'
import { bigint, boolean, index, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/**
 * Website's tables, owned by the module (plan/phase-module-repos.md R4; website on the SDK).
 *
 * Where they live: core migrations 0072 (website_content, website_contact), 0085 (github_connection,
 * github_app_links), 0093/0094 (github_connected_repos) and 0095/0099/0101/0165 (website_services)
 * created them in the company schema before module schemas existed; the host adopts them into
 * mod_website with their data when it provisions the module (src/lib/server/module-db-adopt.ts),
 * leaving a compatibility view in the company schema for a rollback to an older core (and for the
 * core's assisted-onboarding read of website_content / github_app_links until the contract release).
 * The module reaches them on its own connection (`ctx.data.db()`, search_path mod_website, so the
 * names here stay unqualified). No RLS (there never was any on these tables): pages run every read
 * and change through the module's tools as the signed-in owner.
 *
 * Foreign keys into the core, undeclared here (a module never imports a core table):
 * website_services.mail_key_id keeps 0099's reference to user_api_key (ON DELETE SET NULL). None of
 * these tables references "user", so nothing cascades from a member's removal (no memberRemoved hook).
 */

/** Content objects rendered by the public pages under /s/[slug] (migration 0072). */
export const websiteContent = pgTable('website_content', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  kind: text('kind', { enum: ['page', 'doc'] }).notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  visibility: text('visibility', { enum: ['private', 'public'] }).default('private').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Captured contact-form submissions (migration 0072). */
export const websiteContact = pgTable('website_contact', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name'),
  email: text('email').notNull(),
  message: text('message'),
  source: text('source').default('website').notNull(),
  principalId: text('principal_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Services deployed from connected GitHub repos (migration 0095). No env values here (ee's sealed
 * store). `contract` is the build-form values of the last healthy deploy (migration 0101). An app's
 * addresses are ee's routes (the `host` copy was dropped, migration 0165).
 */
export const websiteServices = pgTable(
  'website_services',
  {
    name: text('name').primaryKey(),
    kind: text('kind', { enum: ['web', 'backend'] }).notNull(),
    repoFullName: text('repo_full_name').notNull(),
    branch: text('branch').notNull(),
    repoId: bigint('repo_id', { mode: 'number' }),
    authKind: text('auth_kind', { enum: ['public', 'github_app', 'deploy_key'] }).notNull(),
    autoDeploy: boolean('auto_deploy').default(false).notNull(),
    state: text('state', { enum: ['new', 'deploying', 'healthy', 'failed'] })
      .default('new')
      .notNull(),
    lastRev: text('last_rev'),
    lastError: text('last_error'),
    lastDeployedAt: timestamp('last_deployed_at', { withTimezone: true }),
    lastDeployedBy: text('last_deployed_by'),
    /** The mail-only user_api_key sealed into the app as EE_API_KEY (migration 0099); null = email off. */
    mailKeyId: uuid('mail_key_id'),
    /** The saved build settings (contract form) of the last healthy deploy (migration 0101). */
    contract: jsonb('contract'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('website_services_repo_branch_idx').on(t.repoId, t.branch)],
)

/** The company's GitHub App (migration 0085). Credentials live sealed in one column. */
export const githubConnection = pgTable('github_connection', {
  id: text('id').primaryKey().default('github'),
  appId: bigint('app_id', { mode: 'number' }).notNull(),
  appSlug: text('app_slug').notNull(),
  clientId: text('client_id').notNull(),
  htmlUrl: text('html_url').notNull(),
  sealedCredentials: text('sealed_credentials').notNull(),
  installationId: bigint('installation_id', { mode: 'number' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Legacy github.app_create links (migration 0085). */
export const githubAppLinks = pgTable('github_app_links', {
  workload: text('workload').primaryKey(),
  repoFullName: text('repo_full_name').notNull(),
  ref: text('ref').notNull(),
  autoDeploy: boolean('auto_deploy').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Repositories connected to the company (migrations 0093, 0094). No tokens and no key material:
 * `github_app` rows record the installation id; `deploy_key` rows record ee's key id.
 */
export const githubConnectedRepos = pgTable(
  'github_connected_repos',
  {
    repoId: bigint('repo_id', { mode: 'number' }),
    branch: text('branch').notNull(),
    fullName: text('full_name').notNull(),
    htmlUrl: text('html_url').notNull(),
    cloneUrl: text('clone_url').notNull(),
    visibility: text('visibility', { enum: ['public', 'private'] }).notNull(),
    authKind: text('auth_kind', { enum: ['public', 'github_app', 'deploy_key'] }).notNull(),
    installationId: bigint('installation_id', { mode: 'number' }),
    deployKeyId: text('deploy_key_id'),
    connectedBy: text('connected_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('github_connected_repos_repo_branch_unique').on(t.repoId, t.branch),
    uniqueIndex('github_connected_repos_name_branch_unique').on(sql`lower(${t.fullName})`, t.branch),
  ],
)
