/**
 * deliver — the C2 compile stage for Owl markup:
 *
 *   buildOwlMjmlDocument  →  mjml2html  →  finalizeDeliveryHtml
 *
 * C1 (`compileOwlHtml`) stays the deterministic studio markup stage; this
 * stage turns it into delivery HTML with MJML's MSO/VML conditionals and
 * responsive scaffold. Server only (mjml is imported lazily).
 */
import type { MjmlResult } from 'mjml'
import { finalizeDeliveryHtml } from './postprocess'
import { buildOwlMjmlDocument } from './mjml-map'

/** MJML → html. `validationLevel: 'skip'`: the raw Owl markup rides inside mj-raw, MJML only builds the frame. */
export async function transpileMjml(xml: string): Promise<MjmlResult> {
  const { default: mjml2html } = await import('mjml')
  return mjml2html(xml, { validationLevel: 'skip', minify: false, keepComments: true })
}

export async function deliverOwlHtml(compiledMarkupHtml: string): Promise<string> {
  const map = buildOwlMjmlDocument(compiledMarkupHtml)
  const { html } = await transpileMjml(map.xml)
  return finalizeDeliveryHtml(html, { canvasOwlId: map.canvasOwlId })
}
