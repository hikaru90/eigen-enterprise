// Brand as an official module (plan/phase-module-releases.md §10; on the SDK: plan/phase-module-repos.md):
// built by scripts/module-build into modules-dist/brand/<version>/ and loaded by the core's module host
// at boot. Its pages (/brand: the guideline, the picker, the design system, extraction, the set editor,
// Social, Material) and endpoints (/api/brand) are routes/; they reach the module's context through
// context.ts, which tools(ctx) binds when the host loads the module. The corpus and the picker index
// ride in the bundle. Its tables live in its own schema mod_brand (schema.ts; adopted from the company
// schema by the host); its approval gates and system seeding are on the manifest.
// The active visual set re-skins the whole app: the core reads it itself
// ($lib/server/brand-theme/active-visual-set, raw SQL wherever the table is) and applies it with the
// theme format this module writes with (eigen-sdk/official/brand-theme, which the core re-exports).
// No member lifecycle hook: no brand table references "user" (the *_by columns are attributions), so
// nothing cascaded from a removed member before, and brand content stays with the company.
import { defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindBrandContext } from './context'
import { brandManifest } from './manifest'
import { createBrandTools } from './tools'

export default defineOfficialModule({
  manifest: brandManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindBrandContext(ctx)
    return createBrandTools()
  },
})
