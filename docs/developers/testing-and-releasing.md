# Testing and releasing

## The idea

- You develop against tests. There is no dev server.
- A plain push runs **no gate**, and GitHub Actions runs no tests. Pushing is cheap and fast.
- **A release is the gate.** Pushing a `v*` tag runs everything locally first: lint, types, the
  contract check, unit and component tests, an upgrade rehearsal and the browser journeys. Nothing is
  released that didn't pass.
- Releases go out in **batches**: the owner calls a release when a batch of visible work is ready, not
  per feature or fix.

## Test layers

| Layer | Command | Files | Runs in |
| --- | --- | --- | --- |
| Unit | `npm run test:unit` | `*.spec.ts` under `src/`, `modules/`, `scripts/`, `contracts/`, `company-modules/` | Node |
| Database | (part of unit) | `*.integration.spec.ts`, `*.pg.spec.ts` | Node + test Postgres; skipped without `DATABASE_URL` |
| Component | `npm run test:components` | `*.svelte.spec.ts`, **only** those listed in `vitest.browser.config.ts` | Real Chromium |
| E2E | `npm run test:e2e -- <file>` | `src/routes/e2e/*.e2e.ts` | Playwright against a throwaway harness |

Notes:

- `npm test` runs unit **and** e2e. Use `npm run test:unit` for a quick run.
- The e2e harness gives each worker its own database (cloned from a migrated template), its own
  `vite dev` on :4173 (then :4200+), a mock model gateway on :5199, mock hub and GitHub servers, and
  `MAIL_TRANSPORT=fake`. It never reuses a running server, and everything stops when the run ends.
- Fix mocks and causes; never weaken an assertion to make something pass.
- Other checks: `npm run check` (svelte-check), `npm run lint`, `npm run lint:migrations`,
  `npm run contract:check`.

### The test cache

The gate only re-runs what a change can reach. Each test file records the last commit it passed on;
unit tests use Vitest's import graph plus the files they read, e2e uses recorded coverage down to the
line. Translation, migration and version-bump changes are narrowed to the code they reach.
`EE_GATE_FULL=1` runs everything. Details: `scripts/test-cache/README.md`.

## Pushing

```sh
npm run push -- origin <branch>:main      # no gate
```

`scripts/push.sh` and `.githooks/pre-push` let a push without a release tag straight through.

## Releasing

Only the owner calls a release. The release runs as one command:

```sh
npm run push -- origin main vX.Y.Z
```

which, before git connects:

1. **Local CI gate** (`scripts/ci-gate.sh` → `npm run ci:local`): lint, migration lint, svelte naming,
   svelte-check, fetching the pinned modules, contract check, module surface check, unit and component
   tests.
2. **Tag gate** (`scripts/tag-gate.sh`), on a clean tree only:
   - the **upgrade rehearsal**: the previous release's schema plus demo data, then this tree's
     migrations, then the previous release's read checks, so a rollback stays safe;
   - **e2e** through the test cache.

Each gate stamps the commit, so a re-run after a fix only repeats what the fix touched. A failed gate is
fixed and re-run; it's never answered with a new version number.

Because the e2e servers watch the checkout, run a release from a detached worktree of the tag, not from
a checkout where other people or agents are editing.

When the tag reaches GitHub, `.github/workflows/release.yml` checks it matches `package.json`'s
`version`, builds the release on amd64 and arm64 (`scripts/release.sh`), signs `SHA256SUMS` with the
Ed25519 release key, verifies it against the public key in `ee/install.sh`, and publishes the GitHub
release. Boxes then upgrade with `ee upgrade` or from Settings → Updates.

`scripts/release.sh <arch>` builds the tarball: it bundles `ee`, fetches and verifies the modules pinned
in `modules.lock.json`, builds the app in a `node:22` container, and adds LiveKit and a headless
Chromium.

## Migrations

- One file per change: `drizzle/NNNN_name.sql`, plus an entry in `drizzle/meta/_journal.json` (next
  `idx`, `tag` = file name without `.sql`), plus the schema change in `src/lib/server/db/`.
  `scripts/migrate.mjs` refuses a file that isn't in the journal.
- Each file runs in its own transaction and the runner stops at the first error.
- **Add only.** `npm run lint:migrations` refuses drops, renames, type changes and `SET NOT NULL`.
  Those go **one release later** in a file whose first line is `-- ee:contract`, once nothing reads the
  old shape. A contract migration moves the downgrade floor.
- `-- ee:no-transaction` as the first line is allowed only for `CREATE/DROP INDEX CONCURRENTLY`,
  `REINDEX CONCURRENTLY` and `ALTER TYPE … ADD VALUE`.
- Prepared contract files wait in `drizzle/next-release/`.
- Official modules have their own `migrations/` in their own schema, with the same add-only rule.
  A company export takes their tables in full. A column only one person may read is marked in the module's migration
  (`COMMENT ON COLUMN … IS 'ee:private'`) and stays out.

Apply migrations to the test database with `npm run db:migrate`.
