# Module tables: every module can have its own tables in the company's Postgres

**Status:** PROPOSED, 2026-12-09. Nothing is built yet.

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
