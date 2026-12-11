/**
 * renderOwlDocHtml — the one pipeline from an `OwlDoc` to delivery HTML:
 * compose → slots → compile (C1) → MJML deliver (C2). Shared by the builder's
 * preview (`compileOwlDoc`) and every send (templates/render.ts). Server only.
 */
import { parseDocument, serialize } from './parser'
import { composeEmailHtml } from './shell'
import { compileOwlHtml } from './compile'
import { deliverOwlHtml } from './deliver'
import { applySlotValues } from './slots'
import { resolveMarkdownLinkColors } from './markdown'
import type { OwlDoc } from './studio'
import type { OwlIssue } from './format'

export type RenderOwlDocHtmlOptions = {
  /** Design tokens: token name -> literal value (the email brand, templates/brand.ts). */
  tokens?: Record<string, string>
}

export type RenderOwlDocHtmlResult = {
  html: string
  issues: OwlIssue[]
}

/**
 * C1 — compose + compile an OwlDoc to studio markup (pre-MJML). This is the
 * deterministic fixed-point stage that AI/Pi whole-template edits operate on
 * and that feeds the MJML delivery stage. Deterministic; issues are returned
 * alongside output, never thrown.
 */
export function renderOwlMarkupHtml(
  doc: OwlDoc,
  ctx: RenderOwlDocHtmlOptions = {},
): RenderOwlDocHtmlResult {
  const composed = composeEmailHtml(
    doc.shell,
    doc.sections.map((s) => s.html),
    { preheader: doc.preheader },
  )

  const parsed = parseDocument(composed.html)
  const mdColors = resolveMarkdownLinkColors(ctx.tokens)
  applySlotValues(parsed, doc.slotValues, mdColors)

  const result = compileOwlHtml(serialize(parsed), {
    kind: 'marketing',
    tokens: ctx.tokens,
  })

  return { html: result.html, issues: [...composed.issues, ...result.issues] }
}

/**
 * C2 — the delivery render: C1 markup wrapped in MJML (MSO/VML conditionals,
 * responsive scaffold) and post-processed. This is the html that previews,
 * saves, exports and every outbound send use.
 */
export async function renderOwlDocHtml(
  doc: OwlDoc,
  ctx: RenderOwlDocHtmlOptions = {},
): Promise<RenderOwlDocHtmlResult> {
  const markup = renderOwlMarkupHtml(doc, ctx)
  return { html: await deliverOwlHtml(markup.html), issues: markup.issues }
}
