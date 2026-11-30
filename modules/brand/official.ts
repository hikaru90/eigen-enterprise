// Brand as an official module (plan/phase-module-releases.md §10): built by scripts/module-build into
// modules-dist/brand/<version>/ and loaded by the core's module host at boot. Its pages (/brand: the
// picker, the design system, extraction, the set editor, Social, Material) and endpoints (/api/brand)
// are routes/; the corpus and the picker index ride in the bundle. Its tables stay in the core's schema
// (src/lib/server/db/brand.schema.ts); its approval gates and system seeding are on the manifest.
// The active visual set re-skins the whole app: the core reads it itself
// ($lib/server/brand-theme/active-visual-set) and applies it with the core-owned theme format
// ($lib/brand-theme), which this module's views use too.
import { brandManifest } from './manifest'
import { createBrandTools } from './tools'

export default {
  manifest: brandManifest,
  tools: () => createBrandTools(),
}
