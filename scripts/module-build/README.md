# Official-module build

Turns one official module's source folder into a bundle the running core loads without a rebuild
(plan/phase-module-releases.md §9; the contract is `contracts/official-module.ts`).

```sh
npx svelte-kit sync                                   # once per checkout (tsconfig.json extends .svelte-kit/)
node scripts/module-build/surface.mjs                 # regenerate the host surface after import changes
npm run module:build -- contracts/fixtures/official-modules/hello   # or an id under modules/, or --all
npm run module:build -- hello --out /tmp/dist         # another dist root
node scripts/module-build/surface.mjs --check         # exits 1 when the lock or generated TS is stale
```

## Module source layout

```
modules/<id>/
  release.json          { "id", "version" (semver), "coreApi": "^1.0.0", "mounts": [{ "prefix", "kind": "page"|"api" }],
                          "ports"?: ["<id>.<name>", …] }  (the ports official.ts provides; copied to module.json)
  official.ts           default export { manifest, tools(ctx), ports?(ctx), start?(ctx), stop? }  (OfficialModuleDefinition minus routes, embeds)
  embeds/<name>/        +embed.svelte (data, form), +embed.server.ts (load, actions; optional): embed <id>.<name> (§11)
  routes/<url path>/    +page.svelte, +page.server.ts (load, actions), +layout.svelte, +layout.server.ts (load),
                        +server.ts (GET/POST/PUT/PATCH/DELETE); segments: static, [param], [...rest] (last only)
  migrations/           NNNN_name.sql + meta/_journal.json (the drizzle/ format)
```

- The URL is the folder path: `routes/m/hello/[id]/+page.svelte` → `/m/hello/[id]`. Every page lies
  under a `page` mount, every endpoint under an `api` mount, or the build fails.
- Not supported (the build fails): route groups, `[[optional]]`, `[x=matcher]`, `+page.ts`,
  `+layout.ts`, `+error.svelte`, a `+page.server.ts` without `+page.svelte`, `$env/static/*`.
- Route files type themselves with `$lib/module-kit/types` (it replaces `./$types`).

## Bundle

`<dist root>/<id>/<version>/` (default dist root `modules-dist/`, gitignored):

- `module.json`: validated with `officialModuleJson`; `hostSurface` = sha256 of
  `contracts/host-surface.lock.json`, `commit` = git HEAD, `migrations` = the journal tags, `css`.
- `server.mjs`: one ESM file, default export `{ ...official, routes }`. Each route has `pattern`,
  `layoutLoads` (one entry per module layout level on the way, outer → inner: its `+layout.server.ts`
  load or `null`), `page { load, actions, render, client }` and/or `endpoint`. `render(props)` is a
  `svelte/server` render of a generated island root: the layouts' `+layout.svelte` (outer → inner,
  `data = props.layoutData[level]`, `children` snippet) around `+page.svelte` (`data`, `form`).
- `client/pages.js`: ONE entry for all of the module's pages (every `page.client`; its root shows the page for
  `props.route`, so a layout the pages share stays mounted between them), plus one per embed, each exporting
  `hydrate(target, props)` → `{ update, destroy }`; each entry is its own self-contained bundle (no shared chunks), so two islands of one module share no shim state.
  Vite `base` is `/_modules/<id>/<version>/`. `client/<id>.css`: the module's Tailwind.
- `migrations/`: copied as is.
- §11 embeds: `embeds` in server.mjs, one `{ name, load, actions, render, client }` per `embeds/<name>/`
  (`render` = `svelte/server` render of `+embed.svelte` with `data` and `form`; `client/embed-<name>.js`
  is its client entry, the same machinery as a page's); module.json `embeds` lists the names.
  module.json `ports` = release.json `ports`; the loader refuses a bundle whose `ports(ctx)` keys differ.
- Every client entry's `hydrate(target, props, host?)` keeps `host` (an embed's own host API: its
  forms post to `/_embed/<id>/<name>?/<action>`, its `invalidateAll` refreshes the host page and
  then the embed). One island per bundle is on screen at a time: a second hydrate throws (so an
  embed cannot sit on its own module's page).

`<dist root>/DISTRIBUTION.json` = `{ "modules": { "<id>": "<version>" } }`: after each build the
entry for that id becomes the built version unless a newer (semver) version is already listed.

## Import rules

Server build (`server.mjs`):

| import                                                                                                              | becomes                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `$lib/...` (not `.svelte`, not `$lib/components/**`, not `$lib/module-kit/**`), `@sveltejs/kit`, `$app/*`, `$env/*` | a read of `globalThis[Symbol.for('eigen.host-surface/1')][specifier]`; throws at load when the surface or the specifier is missing |
| node builtins, root `package.json` `dependencies`                                                                   | external (resolved from the core's node_modules)                                                                                   |
| everything else (module files, `.svelte`, `$lib/components/**`, svelte, devDependencies)                            | bundled                                                                                                                            |

Client build: Svelte, bits-ui, the SDK's UI kit and the island shims are reads of the kernel's UI kit
(`ui-kit.mjs`; `--ui-kit` builds it, `--all` too); each entry is a factory, `createIsland(uiKit)`. Everything else is bundled, except `$app/navigation`,
`$app/forms`, `$app/state`, `$app/stores`, `$app/paths`, `$app/environment`, `$env/dynamic/public`,
which map to `src/lib/module-kit/shims/` (they talk to `window.__eigenIslandHost`). A name a shim
does not export, or any other `$app/*` / `$env/*`, fails the build. The island's `page.data` is
what SvelteKit gives a page: `{...coreData, ...data}`, where `coreData` is the core's current
`page.data` (`IslandHostApi.coreData()`, taken on hydrate and on every `update`).

Navigation lifecycle (plan §13): the client `$app/navigation` shim also exports `beforeNavigate`,
`afterNavigate` and `onNavigate` with SvelteKit's call shape (call them while a component
initialises). They register with the core router through `IslandHostApi` (link clicks, goto,
Back/Forward and leaving the page; `cancel()` stops it) and drop when the component is destroyed.
`afterNavigate` also fires once on mount (`type: 'enter'`), as SvelteKit's does.

Client services (plan §13): the specifiers in the contract's `ISLAND_CLIENT_SERVICES`
(`$lib/calls/live-calls.svelte`, `$lib/messages/self-presence.svelte`,
`$lib/presence/company-presence.svelte`, `$lib/presence/focus.svelte`) map to bridges in
`src/lib/module-kit/shims/bridges/`: the same getters (`getLiveCalls()` …) returning the core's own
keeper through `IslandHostApi.service(name)`, with an island-side `$state` bumped by the keeper's
change feed, so island templates update with the core. Only the getters (and types) are exported;
the classes and setters stay the core layout's. A missing service throws `service_unavailable`.
The list is locked in `contracts/host-surface.lock.json` (`clientBridges`). In the server build
the same specifiers map to `shims/server/bridges/`: fresh, never-connected keepers, as the core's
own server render of the nucleus layout has them.

Shell flags (plan §13): a module page's load may return `shell: { callTab?: boolean }`
(`moduleShellFlags`; any other key fails the page). The page host takes it out of the module data
and lifts the flags into the core page data, where the nucleus layout reads them.

Server build: `$app/state`, `$app/stores`, `$app/navigation`, `$app/forms` (and the §13 bridged specifiers) map to
`src/lib/module-kit/shims/server/` (the core's copies only work inside the core's own render).
`state`/`stores`: `page` from the props `render()` received (`data` = `{...coreData, ...data}`,
`coreData` being the core's layout data, server only, never in the browser payload), `navigating`
and `updated` inert. `navigation`: inert (hooks register nothing, calls resolve). `forms`: `enhance`
is a no-op action, `applyAction` does nothing, `deserialize` parses as SvelteKit's.

CSS: Tailwind v4 compiled against `src/routes/layout.css` by `@reference` (the core's theme, variants and
custom utilities), for the class candidates of the module's own files. Two layers (`MODULE_CSS_LAYERS`):
`modules`, above the core's utilities, holds what the core's sheet lacks and the module's `design` tokens;
`modules-base`, below them, what the core has today, so the module keeps its look if a later core drops the
class. The kit's own classes are in the core's sheet.

## Host surface

`surface.mjs` scans every `modules/*/release.json` module plus `contracts/fixtures/official-modules/*`
(official.ts, routes/, and what they import, `.svelte` scripts included) for host specifiers, lists
each core file's runtime export names, and writes `contracts/host-surface.lock.json` and
`src/lib/module-host/surface.generated.ts` (`HOST_SURFACE`, `HOST_SURFACE_SHA256`), both
prettier-formatted. A build fails when a module imports a specifier missing from the lock.

## Releases

**In every core release.** `scripts/release.sh` (in its build container, after `npm run build`) runs
`surface.mjs --check` and `build.mjs --all` (every `modules/*/release.json`, never the fixtures) and
ships `modules-dist/` in the tarball: `<app>/modules-dist/<id>/<version>/` + `DISTRIBUTION.json`
(`{"modules":{}}` while no module has moved). These are the defaults a box boots.

**On its own train.** `scripts/module-release.sh <id>` builds `modules/<id>` into
`dist/module-release/`: `<id>-<version>.tar.gz` (the bundle dir at the archive root; packed by
`scripts/module-release-pack.mjs`: ustar, sorted, mtime 0, root-owned, gzip with no name or time,
so one bundle gives one sha256 on any machine) and `SHA256SUMS`, signed (`SHA256SUMS.sig`) with
`~/.config/eigenenterprise/release-signing.pem` when it exists, like `scripts/release.sh`. One build
for every CPU: `server.mjs` is JS and the core's packages resolve at runtime.

Cutting one (the owner):

```sh
# bump "version" in modules/<id>/release.json, commit, push (npm run push -- origin main)
git tag mod/<id>/v<version> && git push origin mod/<id>/v<version>
```

`.github/workflows/module-release.yml` refuses a tag whose version is not the release.json one,
builds, signs with `EE_RELEASE_SIGNING_KEY`, refuses unless the signature verifies against the key
`ee/install.sh` embeds, and publishes the GitHub Release `mod/<id>/v<version>` with
`--latest=false` (install.sh reads `releases/latest/download`, which must stay the core). Notes: the
commits touching `modules/<id>` since the previous `mod/<id>/v*` tag.

**On a box** (`src/lib/module-host/{download,verify}.ts`): `kernel.module_release_install {id,
version}` loads a version found under `modules-dist/` or `$EE_STATE_DIR/official-modules/`; any
other is fetched from the box's release source (ee's `settings.releaseSource`, the one the core
upgrades from):

| source | files at                                                                     |
| ------ | ---------------------------------------------------------------------------- |
| github | `https://github.com/<repo>/releases/download/mod%2F<id>%2Fv<version>/<file>` |
| dir    | `<path>/mod/<id>/v<version>/<file>` (copy `dist/module-release/*` there)     |
| url    | `<base>/mod/<id>/v<version>/<file>`                                          |

It verifies `SHA256SUMS.sig` with the release key or its backup (`ee/src/release-key.ts`) and the
tarball's sha256, refuses any entry that is not a relative file or directory (absolute, `..`, link,
device), unpacks into `$EE_STATE_DIR/official-modules/<id>/<version>/` and loads it. That root holds
a `node_modules` link to the running core's, re-made when the core moves. Boot loads the recorded
version from there with no network. `kernel.module_release_available {id}` lists the released
versions (GitHub: the public releases API, unauthenticated; dir: its folders; a url source cannot
be listed and says so).
