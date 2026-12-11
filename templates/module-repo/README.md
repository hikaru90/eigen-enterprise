# ee-mod-__ID__

An official eigenEnterprise module in its own repo (`hikaru90/ee-mod-<id>`, plan/phase-module-repos.md).
It reaches the core only through the vendored SDK (`vendor/eigen-sdk/`, pinned to a `coreApi`
version) and ships as a signed bundle the core loads in process.

This folder is the template (`templates/module-repo/` in eigen-enterprise). Don't copy it by hand:
`scripts/module-extract.sh <id>` in the core moves `modules/<id>/` here with its history.

## Layout

| Path | What |
|---|---|
| `release.json` | `id`, `version` (semver), `coreApi` (range), `mounts`, optional `ports`: what the build reads |
| `official.ts` | `{ manifest, tools(ctx), ports?, start?, stop? }` (the core's `contracts/official-module.ts`) |
| `routes/`, `embeds/`, `migrations/` | pages and endpoints, embeds, the module's own schema (the core's `scripts/module-build/README.md`) |
| `*.spec.ts` | unit tests (vitest), against the vendored test kernel (`eigen-sdk/official/test-kernel`) |
| `vendor/eigen-sdk/` | the SDK, copied from the core; `.sdk-version` = `coreApi`, `.sdk-commit` = the core commit it came from |
| `scripts/check-imports.mjs` | R1: only the SDK, own files and npm packages declared in `package.json` |

## Develop and test

```sh
npm install
npm run gate              # check:imports + check:types + test: no core checkout needed
```

Allowed imports: `./…` inside this repo, the SDK as `eigen-sdk/…` (`eigen-sdk/official`,
`eigen-sdk/official/test-kernel`; tsconfig paths, the vitest alias and the release build resolve it to
`vendor/eigen-sdk/`, the core to `contracts/sdk/`; never a relative path into `vendor/`), `node:*`,
packages in `package.json`, and the island shims the module build provides (the SDK's
`island-shims.json`). Never `$lib/*`, never another module (use its port or embed, R5).
npm packages must be ones the core also ships, at the core's range: the bundle resolves them from the
core at runtime.

To see the module running, release it and install it on a box (below); there is no dev server.

## Update the SDK

From an eigen-enterprise checkout at the core version you target:

```sh
node scripts/sdk-vendor.mjs /path/to/ee-mod-<id>
```

It replaces `vendor/eigen-sdk/` and rewrites `.sdk-version` and `.sdk-commit`. Commit the result. Raise
`coreApi` in `release.json` when the module starts using something newer.

## Release

1. Bump `version` in `release.json`, commit, push.
2. `git tag v<version> && git push origin v<version>`.
3. `.github/workflows/release.yml` runs the gate, checks out the core at `.sdk-commit`, builds the
   bundle with the core's own `scripts/module-release.sh <this repo> --out …` (the same build and
   reproducible pack the core uses), signs `SHA256SUMS` with `EE_RELEASE_SIGNING_KEY`, verifies it
   against the key the core's `ee/install.sh` embeds, and publishes `<id>-<version>.tar.gz`,
   `SHA256SUMS`, `SHA256SUMS.sig` as a GitHub release in this repo (never "latest").
4. The release notes carry the `modules.lock.json` line. Paste it into the core's lock to ship this
   version in the next core release.

Repo secrets: `EE_RELEASE_SIGNING_KEY` (the release key, never logged) and `EE_CORE_READ_TOKEN` (read-only
access to `hikaru90/eigen-enterprise` for the build).
