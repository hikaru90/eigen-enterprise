/**
 * An email built in the builder (template format `owl`) rendered for a send
 * or a preview: the doc goes through Owlery's pipeline (compose → slots →
 * compile → MJML deliver) with the email brand as design tokens, and the
 * {{ variables }} are filled after it, with the same rules as every other
 * template (templates/variables.ts: values HTML-escaped, `| "fallback"`,
 * missing ones reported). Server only.
 */
import type { OwlIssue } from './format'
import { placeholderVault } from './placeholders'
import { renderOwlDocHtml } from './render-doc'
import { extractSectionHtml, owlSectionSlots, type OwlSectionSlots } from './studio-server'
import { mapOwlDocTexts, owlDocTexts, type OwlDoc } from './studio'
import { escapeHtml, placeholders, substitute } from '../variables'

export type OwlRender = {
  html: string
  missing: string[]
  /** Compiler issues (lint, heal, unresolved tokens): shown in the builder, never block a send. */
  issues: OwlIssue[]
  /** Per section id: its content slots (the builder's Content panel). */
  sectionSlots: OwlSectionSlots
  /** Per section id: its rendered root (the builder's thumbnails). */
  sectionHtml: Record<string, string>
}

export async function renderOwlTemplate(
  doc: OwlDoc,
  values: Record<string, string>,
  tokens: Record<string, string>,
): Promise<OwlRender> {
  const vault = placeholderVault(owlDocTexts(doc))
  const out = await renderOwlDocHtml(mapOwlDocTexts(doc, vault.protect), { tokens })
  const missing = new Set<string>()
  const html = vault.restore(out.html, (placeholder) => {
    const r = substitute(placeholder, values, { escape: true })
    for (const name of r.missing) missing.add(name)
    // A missing one stays visible as written (the preview shows it; a send refuses it).
    return r.missing.length > 0 ? escapeHtml(placeholder) : r.output
  })
  // The compiler looks for the unsubscribe placeholder in its own output, where it is a token.
  const hasUnsubscribe = vault.placeholders.some((p) => placeholders(p)[0]?.name === 'unsubscribe_url')
  const issues = out.issues.filter((i) => !(hasUnsubscribe && i.code === 'lint.unsubscribe-missing'))
  return {
    html,
    missing: [...missing],
    issues,
    sectionSlots: owlSectionSlots(doc),
    sectionHtml: extractSectionHtml(html, doc.sections),
  }
}
