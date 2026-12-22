# Modules

Every area of the product (email, drive, calendar, calls, CRM, …) is a **module**: its tools, its
events, its own data and, where it needs them, its own pages. This page explains the three kinds of
module, the contract between modules and the core, and how you change one.

## Why modules are built this way

Every box has an assistant that can build new modules for its company. So no two boxes run the same
software, and the core can't be tested against all of them. The design follows from that:

- Modules reach the core **only through a narrow, versioned contract**, never through its internals.
- Contract changes are additive. A breaking change is a deprecation with a migration note written so an
  agent can apply it.
- When an update breaks a company's module, the module is switched off loudly and the box's assistant
  repairs it. A module never holds an update back.
- Modules are about **functionality**: data, tools and events. How things look is the core's job, so
  custom module pages are for real apps (the drive editor, calls, messages, the brand canvas).

## The three kinds

| Kind | Where the code lives | How it runs | Manifest |
| --- | --- | --- | --- |
| **Core module** | `src/lib/core-modules/<id>/` | Compiled into the core, wired in `modules/index.ts` | `manifest.ts` |
| **Official module** | Its own repo, `hikaru90/ee-mod-<id>` | Signed bundle, pinned in `modules.lock.json`, loaded in-process | `release.json` + `official.ts` |
| **Company-built module** | A git repo on the box, `$EE_STATE_DIR/module-repo/<id>/` | Its own process under systemd, talks to the kernel over a socket | `module.yaml` |

### Core modules

`assistant`, `chat-gateway` (Telegram), `company-modules` (the tools for building company modules),
`email` (also the `owlery` namespace), `members`, `memory` (also `tasks`, `reminders`, `questions`,
`brain`) and `orchestrator` (the agent's own hands: repo worktrees and the build log).

### Official modules

`brand`, `calendar`, `calls`, `contacts`, `contribute`, `coworkers`, `crm`, `demo`, `domains`, `drive`,
`messages`, `recap`, `repos`, `search-console`, `support`, `traces`, `website`. (The makers' hubs for
wishes, modules and sign-in run on eigenEnterprise Cloud, never on a company's server.) The current versions are in
[`modules.lock.json`](../../modules.lock.json):

```json
"calendar": {
  "version": "1.6.0",
  "repo": "hikaru90/ee-mod-calendar",
  "sha256": "faa695b4…"
}
```

The core contains **no source** for these, and must not import them (`modules/moved-boundary.spec.ts`).
It reaches them through their tools, events, ports and embeds.

An official module repo looks like this (from `templates/module-repo/`):

| Path | What |
| --- | --- |
| `release.json` | `id`, `version`, `coreApi` range, `mounts` (`/m/<id>` pages, `/api/m/<id>` endpoints), `ports` |
| `official.ts` | `defineOfficialModule({ manifest, tools(ctx), ports?, events?, start?, stop? })` |
| `routes/`, `embeds/`, `migrations/` | Pages and endpoints, embeddable widgets, its own schema `mod_<id>` |
| `*.spec.ts`, `*.svelte.spec.ts`, `*.pg.spec.ts` | Unit, component and Postgres tests against the vendored test kernel |
| `vendor/eigen-sdk/` | The SDK, copied from the core, pinned to a `coreApi` version |
| `scripts/check-imports.mjs` | Fails on any import outside the SDK, own files and declared packages |

At runtime `src/lib/module-host/` verifies the bundle, provisions the module's schema and role, runs its
migrations as that role, imports its server code, and swaps it in without a restart (restoring the old
version on failure). Module pages are **islands**: rendered on the server and hydrated in the browser
inside the core's shell.

### Company-built modules

The box's assistant builds these with the `modules.*` tools:

1. `modules.scaffold` creates `module.yaml`, a licence, the vendored SDK, one tool and a passing test.
2. `modules.write_file` and `modules.commit` edit the code in the box's own git repo.
3. `modules.publish` sends the commit to the module hub, which returns a signed receipt. The code is
   published under Apache-2.0; data and secrets never are, and a secret scan refuses a publish that
   contains one.
4. `modules.test` runs it the way the box will, without network or secrets.
5. `modules.deploy` runs it as a systemd workload `ee-mod-<id>`. A first deploy, or one that asks for
   more rights, needs an admin's click.

The module talks to the kernel over `eem/1` (JSON-RPC over a Unix socket), and its outbound traffic
goes through an egress proxy limited to the hosts it declared. A real example is
[`company-modules/dataforseo/module.yaml`](../../company-modules/dataforseo/module.yaml):

```yaml
manifest: eigen.module/1
id: dataforseo
requires: { core-api: '^1.0.0' }
start: ['node', '--experimental-strip-types', 'index.ts']
provides:
  tools:
    - name: settings_set
      auditClass: mutate
      approvalRisk: internal
      approval: mode
      roles: [admin]
      activity: "Changed the DataForSEO settings"
permissions:
  secrets: [DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD]
  network: ['api.dataforseo.com:443']
```

Its tools appear in the registry as `x_<id>.<tool>`.

## The contract

Everything a module may rely on is in `contracts/`:

| File | What |
| --- | --- |
| `core-api-version.ts` | `CORE_API_VERSION`, with a log of each bump |
| `core-api.lock.json` | Every tool and event of the contract, with its shape |
| `sdk/` | The SDK modules import as `eigen-sdk/*` (`official`, `official/ui`, `official/test-kernel`, …); `sdk/core-api.ts` is generated |
| `deprecations.ts` | Each breaking change: what, since when, its replacement, and `howToMigrate` (written for an agent) |
| `withdrawals.ts` | Whole tools the owner removed at once, without a window or a major bump: which, when approved, why |
| `conformance/` | Checks that every locked tool, event and slot still exists with a compatible shape |
| `host-surface.lock.json` | The core files an in-process bundle may resolve |

**A module may import:** `eigen-sdk/*`, its own files, `node:*`, packages declared in its
`package.json`, and the `$app/*` island shims. **Never** `$lib/*`, never another module.

**Changing the contract** in the core:

- Additions bump the minor version of `CORE_API_VERSION`. Run `npm run contract:lock` to regenerate the
  lock and the SDK.
- A breaking change needs an entry in `deprecations.ts` with `howToMigrate`, a deprecation window
  (the old shape keeps working meanwhile) and then a major bump. The one exception is a whole tool the
  owner approved removing at once, listed by its exact name in `withdrawals.ts`; never add one without
  that approval.
- `npm run contract:check` (part of the gate) fails on a refused change, a stale lock or a stale SDK.

## Changing an official module

1. Make the change in the module's repo (`hikaru90/ee-mod-<id>`). Run `npm run gate` there: import
   check, svelte-check and tests. It needs no core checkout.
2. Bump `version` in `release.json` and push. The repo's `gate` workflow must pass.
3. Tag `v<version>` and push the tag. The `release` workflow builds the bundle with the core's tooling
   at the SDK's pinned commit, signs it and publishes it.
4. Bump the pin in the core: copy the line from the release notes into `modules.lock.json` and push the
   core. The module reaches boxes with the next core release, or directly through
   `kernel.module_release_install` on a running box.

If the module needs something new from the core, change the contract in the core first (step above),
then re-vendor the SDK into the module (`node scripts/sdk-vendor.mjs <module dir>` from the core).

## Adding a new official module

Start from `templates/module-repo/` (every placeholder is `__ID__`), or move existing code out of the
core with `scripts/module-extract.sh <id>`, which keeps its git history. New modules are born in their
own repo, as `crm` and `support` were.

Until its first signed release, a module the core already names stands in `modules.next.json`
(`"<id>": "hikaru90/ee-mod-<id>"`). `npm run box` then builds it from the repo's `main` for the local
box, and a release refuses to start: release the module, add its pin to `modules.lock.json` and take
the line out of `modules.next.json` first. The file is normally `{}`.
