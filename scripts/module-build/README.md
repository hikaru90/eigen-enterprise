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
  release.json          { "id", "version" (semver), "coreApi": "^1.0.0", "mounts": [{ "prefix", "kind": "page"|"api" }] }
  official.ts           default export { manifest, tools(ctx), start?, stop? }  (OfficialModuleDefinition minus routes)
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
- `client/<entry>.js`: one entry per page (`page.client`, a path under `client/`), exporting
  `hydrate(target, props)` → `{ update, destroy }`; hashed shared chunks in `client/chunks/`.
  Vite `base` is `/_modules/<id>/<version>/`. `client/<id>.css`: the module's Tailwind.
- `migrations/`: copied as is.

`<dist root>/DISTRIBUTION.json` = `{ "modules": { "<id>": "<version>" } }`: after each build the
entry for that id becomes the built version unless a newer (semver) version is already listed.

## Import rules

Server build (`server.mjs`):

| import                                                                                                              | becomes                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `$lib/...` (not `.svelte`, not `$lib/components/**`, not `$lib/module-kit/**`), `@sveltejs/kit`, `$app/*`, `$env/*` | a read of `globalThis[Symbol.for('eigen.host-surface/1')][specifier]`; throws at load when the surface or the specifier is missing |
| node builtins, root `package.json` `dependencies`                                                                   | external (resolved from the core's node_modules)                                                                                   |
| everything else (module files, `.svelte`, `$lib/components/**`, svelte, devDependencies)                            | bundled                                                                                                                            |

Client build: everything is bundled (its own Svelte, `$lib`, components) except `$app/navigation`,
`$app/forms`, `$app/state`, `$app/stores`, `$app/paths`, `$app/environment`, `$env/dynamic/public`,
which map to `src/lib/module-kit/shims/` (they talk to `window.__eigenIslandHost`). A name a shim
does not export, or any other `$app/*` / `$env/*`, fails the build.

CSS: Tailwind v4 compiled against `src/routes/layout.css` by `@reference` (the core's theme,
variants and custom utilities; nothing of the core is re-emitted), for the class candidates found
in every module file and `$lib/components` file the client bundle includes, inside `@layer utilities`.

## Host surface

`surface.mjs` scans every `modules/*/release.json` module plus `contracts/fixtures/official-modules/*`
(official.ts, routes/, and what they import, `.svelte` scripts included) for host specifiers, lists
each core file's runtime export names, and writes `contracts/host-surface.lock.json` and
`src/lib/module-host/surface.generated.ts` (`HOST_SURFACE`, `HOST_SURFACE_SHA256`), both
prettier-formatted. A build fails when a module imports a specifier missing from the lock.
