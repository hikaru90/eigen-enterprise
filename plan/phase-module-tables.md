# Module tables: every module can have its own tables in the company's Postgres

**Status:** BUILT 2026-12-09 on branch `t3/module-tables` (not merged, not released). What was built and what differs: §5.

**Owner's words (2026-12-09):** "why wouldn't a module not get the ability to have its own table in the Postgres database … We just would have to make sure that it's like a unique slug for the table." And on SQLite: "we'll keep postgres for now".

**Replaces:** D7 in `plan/phase-upgrades-u2.md` ("a module persists only through `data.*`"). It fits the owner's words from 2026-11-30 in `plan/phase-module-releases.md` ("they should use the same db. they should just talk to the kernel for it to store the things they want to store").

**Stays:** D16 (no module brings its own datastore, embedded SQLite included). The only storage for a module is its own Postgres schema plus `data.*`.

## 1. Why

A company module (vibe-coded, from the Module hub) can store only JSON files under `extensions/<id>/` in the company data repo. That is right for settings and small documents. It is wrong for real data: thousands of rows a day, queried over months (the first case: search data, `plan/phase-seo-modules.md`). Every company that builds something like time tracking would hit the same wall.

## 2. What a module gets

| | Decision |
|---|---|
| **Name** | One Postgres schema per module, named from its id: `mod_<id>` (e.g. `mod_search_console.daily`). Module ids are unique already, so no two modules collide, and core table names stay free. |
| **Access** | One login role per module. It can use only its own schema. No core table, no other module's schema. Data between modules goes through tools, never shared tables. |
| **Connection limit** | Each role has a fixed `CONNECTION LIMIT`. A module must not be able to use up the company's database (incidents 2026-12-03 and 2026-12-07). |
| **Migrations** | A module ships `migrations/` in the `drizzle/` format, checked by the same lint (add-only; a contract change goes one release later). The kernel runs them on install and upgrade, with bookkeeping in `drizzle.__ee_module_migrations` (as planned in `phase-module-releases.md`). |
| **Rollback** | Migrations only add, so the previous module version still works on the newer tables. |
| **Official modules** | Get the connection through `@eigen/host`, already the plan in `phase-module-releases.md`. |
| **Company modules** (out of process) | ee hands the module its connection (its own role, its own schema) the way it hands secrets, as in D-2 of `phase-module-readiness.md` (own schema + login role for apps). |
| **Backups** | `db.dump` already holds every schema. Nothing to add. |
| **Export** | The company export adds every `mod_*` schema. |
| **Removing a module** | Its schema stays. Deleting the data is a separate admin action: a button in Settings and a kernel tool, with a confirmation. No data disappears silently. |
| **`data.*`** | Stays, for small JSON where git history is worth it (settings, documents). |

## 3. Steps

1. **Kernel:** create schema + role + limit on module install; run module migrations; the delete-data tool and its Settings button; the export includes `mod_*`.
2. **Official modules:** the `@eigen/host` connection is scoped to the module's role.
3. **Company modules:** ee passes the connection; the SDK (`vendor/eigen-sdk/`) gets a small db helper; the scaffold text says "real data goes in your tables, small settings in `data.*`".
4. **Proof:** a test module with one table installs, upgrades with a second migration, rolls back, and cannot read a core table.

## 4. Decisions

- **T1** One schema per module, not a table prefix (owner asked for a unique name; a schema gives it plus access control).
- **T2** Modules never share tables; between modules only tools.
- **T3** Removing a module keeps its data; deleting it is a separate, explicit action.
- **T4** No SQLite or other datastore in modules (D16 stays, owner 2026-12-09).

## 5. As built (2026-12-09)

- **Names.** Schema and role are both `mod_<kernel id, - as _>`: `mod_contacts` for an official module, `mod_x_time_tracking` for the company module `time-tracking` (kernel id `x-time-tracking`). Ids hold no `_`, so a name maps back to one id. Code: `src/lib/server/module-db.ts`.
- **The role.** LOGIN only (no superuser, createdb, createrole, inherit, replication, RLS bypass), `CONNECTION LIMIT 6` (two core processes × its pool of 2 + its LISTEN connection; was 4 until 2026-12-11), `search_path` = its schema. It **owns** its schema, so its migrations run **as the role**: a migration file can reach nothing outside its schema, not even with `RESET ROLE`. Password: HMAC of the module id under `TENANT_MASTER_KEY` (both blue/green slots, a restart and ee's copy agree; nothing new is stored).
- **Core migration 0256.** `REVOKE USAGE ON SCHEMA public FROM PUBLIC` (until now any role could call core functions, SECURITY DEFINER ones included; `eigen_app` gets USAGE explicitly) and row-level security on `drizzle.__ee_module_migrations` (one policy per module role: it reads and writes only its own rows, so a migration and its bookkeeping commit in one transaction).
- **Migrations.** `src/lib/module-host/migrations.ts` for both kinds: every file passes the drizzle/ add-only lint first (`lintMigrations` with the module's folder), then runs in its own transaction as the module role. Official modules: `modules/<id>/migrations` + journal (now also in `npm run lint:migrations`). Company modules: `migrations/NNNN_name.sql` in the bundle, run in name order on every deploy before ee is asked; a misnamed `.sql` under `migrations/` is refused.
- **Connection budget (2026-12-11, v0.5.81 gate: "too many clients" with two e2e shards on max_connections 100).** Every module role adds connections, so the database's worst case is checked at boot (`src/lib/server/db/connection-budget.ts`, called from `boot.ts` before the official modules load; `module-db-live.ts assertLiveConnectionBudget`). Worst case = 2 core processes (both blue/green slots) × (request 20 + background 10 + 2 × statement 5 + auth 5 + core LISTEN 1 + admin 10 = **56**) = 112, + every module (the `mod_*` schemas of this database ∪ the official modules this release ships) × its `CONNECTION LIMIT` 6 (it already covers two processes and its LISTEN; 20 modules = 120), + 20 for ops (pg_dump, pg_cron/pg_net, migrations, psql) = **252**. Postgres's default 100 (97 usable) cannot hold that: before, the same sum was ~92 per process (core 52 + 20 modules × 2 + 2 LISTEN), ~184 for two, and an e2e run with two shards measured 95 of 100 open after two specs. When it does not fit, the app does not start: the error carries the sum, the server's max_connections and what to change. **Decision:** raise `max_connections` to **300** (ee writes it in `conf.d/ee.conf` at `ee bootstrap`; compose's test Postgres passes `-c max_connections=300`) rather than shrink the pools — the core's 20/10/5 come from incidents 2026-12-03 and 2026-12-07, and a module pool of 1 would serialize a module's queries and deadlock any query issued on the pool inside its own transaction. **Existing boxes get there on the upgrade itself (2026-12-12):** every upgrade runs the new release's install.sh → that release's `ee bootstrap` before the new slot starts; `configurePostgres` rewrites ee.conf with `PG_MAX_CONNECTIONS` (ee/src/bootstrap.ts, the one constant) and restarts Postgres once when the file changed or the running `SHOW max_connections` is lower, then fails loud if it is still lower (another conf file overrides it). The old slot's pools reconnect after the restart. ee ships in the same release as the app, so it cannot be older; were the app booted on a lower server anyway, the refusal names `ee upgrade` as the fix and the health gate keeps the old slot.
- **Official modules.** `ctx.db()` in tools/ports/start: the module role's pool (max 2 per slot). From source (CLI, specs) it throws: there is no module database there.
- **Company modules.** The deploy request carries `database.url`; ee keeps it sealed (`_module-databases`), writes `EE_MODULE_DATABASE_URL` into the EnvironmentFile and bind-mounts `/run/postgresql` read-only into the network-less unit (unix socket, SCRAM). SDK: `vendor/eigen-sdk/module-db.ts`, `connectModuleDb()`, no dependencies. The scaffold README says where data goes.
- **Delete.** `kernel.module_data_list` / `kernel.module_data_delete` (admin only, destructive, confirmed by naming the id twice, refused while the module is installed); Settings → Plugins → "Data of removed plugins".
- **Export.** Every table of every `mod_*` schema in full, without a per-table rule.
- **Backups.** `pg_dump` of the whole company database holds every schema (`ee/src/backup/box.ts`), but not the roles. **Restore onto a fresh box (built 2026-12-09):** before `pg_restore --create --exit-on-error`, ee reads the `mod_*` roles the dump names (`pg_restore --list`: entry owners and module schemas) and creates each missing one bare, NOLOGIN with no rights (`ee/src/backup/module-roles.ts`); the restore gives it back its schema, tables, grants and bookkeeping policy. Login, password, limit and search_path stay the kernel's (ee never derives the password): an official module's role is provisioned at every load, a company module's at deploy and, when ee still runs it after the restore (same commit, so no redeploy), at the os start (`ModuleDatabasePort.ensure`). Same box: the roles exist and nothing is created. Proof: `ee/src/backup/module-roles.pg.spec.ts`. The company export is JSONL (no import path restores module schemas), and the upgrade rollback dump (`ee/src/upgrade.ts`) restores on the same box, so neither needs this.
