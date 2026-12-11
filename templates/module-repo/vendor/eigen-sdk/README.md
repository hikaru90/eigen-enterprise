# vendor/eigen-sdk (placeholder)

Replaced by `node scripts/sdk-vendor.mjs <this repo>` run from an eigen-enterprise checkout. It copies
`contracts/sdk/` here and writes `.sdk-version` (the `coreApi` version) and `.sdk-commit` (the core
commit it came from; the release workflow builds against that commit), plus the core sources the UI kit
reaches under `official/ui/core/` (with `manifest.json`). Never edit these files by hand.
