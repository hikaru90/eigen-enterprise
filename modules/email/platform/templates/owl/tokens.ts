/**
 * Design-token resolution. Tokens are authored as `data-owl-token` with the
 * syntax `css-property:token-name`, several separated by `;`
 * (`background-color:primary;color:primaryForeground`). The compiler resolves
 * them to literal values (CSS custom properties do not work in email clients)
 * and leaves the attribute in place so token edits re-apply on the next
 * compile. In eigenEnterprise the tokens are the email brand
 * (templates/brand.ts: primary, surface, foreground, font, radius, …).
 */
import { walkElements, type Document } from './parser'
import { OWL, type OwlCompileContext, type OwlIssue } from './format'
import { mergeStyleDecls, type Decl } from './style'
import { tokenRefs } from './token-refs'

export function applyTokens(doc: Document, ctx: OwlCompileContext): OwlIssue[] {
  const issues: OwlIssue[] = []
  const tokens = ctx.tokens ?? {}

  for (const el of walkElements(doc)) {
    const raw = el.getAttribute(OWL.token)
    if (!raw) continue
    const id = el.getAttribute(OWL.id) ?? undefined
    const resolved: Decl[] = []
    for (const [prop, name] of tokenRefs(raw)) {
      const value = tokens[name]
      if (value) resolved.push([prop, value])
      else
        issues.push({
          code: 'token.unresolved',
          severity: 'warning',
          message: `Unresolved token "${prop}:${name}".`,
          owlId: id,
        })
    }
    if (resolved.length > 0) {
      el.setAttribute('style', mergeStyleDecls(el.getAttribute('style'), resolved, true))
    }
  }

  return issues
}
