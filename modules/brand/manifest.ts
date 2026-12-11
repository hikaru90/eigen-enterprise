import type { OfficialModuleManifestFull } from 'eigen-sdk/official'

/**
 * Brand is a system module (C3): the company's look, always on. An official module since
 * plan/phase-module-releases.md §10: the loader seeds it from this manifest (`system`).
 */
export const BRAND_MODULE_ID = 'brand'

/** Tool names owned by the brand module (single source of truth for the manifest). */
export const BRAND_TOOL_NAMES = [
  'brand.set_create',
  'brand.set_update',
  'brand.set_activate',
  'brand.set_get',
  'brand.set_list',
  'brand.example_add',
  'brand.lexicon_add',
  'brand.criterion_add',
  'brand.token_add',
  'brand.glossary_add',
  'brand.extract_start',
  'brand.extract_guide_start',
  'brand.extract_propose',
  'brand.extract_judge',
  'brand.extract_accept',
  'brand.extract_session_get',
  'brand.corpus_list',
  'brand.corpus_get',
  'brand.corpus_similar',
  'brand.selection_matches',
  'brand.visual_set_create',
  'brand.visual_set_activate',
  'brand.visual_set_get',
  'brand.visual_set_list',
  'brand.visual_set_update',
  'brand.picker_choose',
  'brand.social_post_list',
  'brand.social_post_get',
  'brand.social_post_create',
  'brand.social_post_update',
  'brand.social_post_upload',
  'brand.social_post_delete',
  'brand.social_media_add',
  'brand.social_media_replace',
  'brand.social_media_remove',
  'brand.social_media_reorder',
  'brand.social_caption_suggest',
  'brand.material_export',
  'brand.material_text_suggest',
  'brand.guide_get',
  'brand.guide_save',
  'brand.guide_review',
  'brand.guide_suggest',
  'brand.guide_decide',
  'brand.guide_reset',
  'brand.guide_picture_add',
  'brand.guide_picture_get',
] as const

/** Brand writes the approval policy gates (APPROVAL_REQUIRED_TOOLS): deleting a social post and its files. */
export const BRAND_WRITE_TOOLS = ['brand.social_post_delete'] as const

/**
 * The company's brand as executable context (phase-2c + phase-2d). Guideline
 * mutation is human-admin-only (G8/D5); the approval gates on brand.set_activate
 * and brand.visual_set_activate are the manifest's approvalGated. The extraction judge loop (phase-2d) is
 * human-admin-only too; staging is not publishing. The selection wizard
 * (phase-2d M4) is pure math over the static corpus; activation (M5/V9) is the
 * approval-gated go-live that applies the visual set globally.
 */
export const brandManifest: OfficialModuleManifestFull = {
  id: BRAND_MODULE_ID,
  name: 'Brand',
  version: '0.5.0',
  description:
    'The brand guideline (a process of five phases the company writes and decides step by step, checked by the decision model), and the brand kernel: versioned guideline sets (voice exemplars, lexicon, criteria, visual tokens, glossary) with exemplar-first activation guards, the phase-2d design-system extraction judge loop (site capture or brand guide upload -> propose -> judge -> stage), the phase-2d selection wizard (cluster grid -> centroid matches -> draft visual set), the phase-2d approval-gated go-live (visual_set_activate applies the active set globally), the phase-2d visual editor (seed re-expansion + owner pins, draft-only), and the Social post library (branded graphics or uploaded media, captions per network suggested in the brand voice; nothing is posted to the networks).',
  tools: [...BRAND_TOOL_NAMES],
  permissions: { roles: ['admin', 'agent'] },
  // Phase-2c (G8/D5): guideline-set activation is a strategic brand decision; phase-2d M5 (V9):
  // visual-set activation is THE go-live moment (its tokens re-skin every user-facing surface);
  // Social: an agent's delete of a post and its files. All wait on the approval mode.
  approvalGated: ['brand.set_activate', 'brand.visual_set_activate', ...BRAND_WRITE_TOOLS],
  system: true,
}
