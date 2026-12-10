import { placeholderPattern } from '../variables'
import { unescapePlaceholderQuotes } from './studio'

/**
 * eigenEnterprise's `{{ name }}` / `{{ name | "fallback" }}` placeholders
 * (templates/variables.ts) through the Owl pipeline. The pipeline parses and
 * reserializes HTML (linkedom escapes `"` in attributes), renders text slots
 * as Markdown and wraps everything in MJML — any of which could break a
 * placeholder. So every placeholder is swapped for an opaque token before the
 * pipeline (letters and digits only: nothing in it reads them) and swapped
 * back after it, by the caller's resolver (the renderer substitutes values
 * there). Deterministic: the same texts give the same tokens.
 */

export type PlaceholderVault = {
  /** Replaces every placeholder in `text` by its token (also one whose quotes were written `&quot;`). */
  protect(text: string): string
  /** Replaces every token in `text` by `resolve(<the original placeholder>)`. */
  restore(text: string, resolve: (placeholder: string) => string): string
  /** The protected placeholders, in the order first seen. */
  readonly placeholders: readonly string[]
}

/**
 * A vault for one render. `sources` are all texts that will be protected: the
 * token prefix is chosen so it occurs in none of them, so a restore can never
 * touch authored text.
 */
export function placeholderVault(sources: readonly string[]): PlaceholderVault {
  let prefix = 'eeph'
  while (sources.some((s) => s.includes(prefix))) prefix += 'z'
  const tokenOf = new Map<string, string>()
  const placeholders: string[] = []
  const tokenPattern = new RegExp(`${prefix}(\\d+)q`, 'g')
  return {
    placeholders,
    protect(text) {
      return unescapePlaceholderQuotes(text).replace(placeholderPattern(), (whole) => {
        let token = tokenOf.get(whole)
        if (!token) {
          token = `${prefix}${placeholders.length}q`
          tokenOf.set(whole, token)
          placeholders.push(whole)
        }
        return token
      })
    },
    restore(text, resolve) {
      return text.replace(tokenPattern, (_token, index: string) => {
        const original = placeholders[Number(index)]
        if (original === undefined) throw new Error(`No placeholder behind the token ${prefix}${index}q`)
        return resolve(original)
      })
    },
  }
}
