import { labelsOf, textOf, type Guide } from './progress'
import { STEPS, type Column, type Field, type Kind, type Locale, type Placeholder, type Row } from './steps'

/**
 * Placeholders and worked examples on the page (plan §2). A placeholder says what belongs in a
 * field as a half-started answer; with {fieldId} it names an earlier answer, with {row:column} a
 * cell of its own row. The first candidate whose tokens are all filled is shown. Structure only.
 */

const allFields = (): Field[] => STEPS.flatMap((s) => s.fields)

/** An earlier answer as a short text: a written text, or what was circled. */
function answerFor(g: Guide, id: string, locale: Locale): string {
  const f = allFields().find((x) => x.id === id)
  if (f && (f.type === 'circle' || f.type === 'chips')) return labelsOf(g, f, locale).join(', ')
  return textOf(g, id).trim().replace(/[.]+$/, '')
}

export function fillPlaceholder(p: Placeholder | undefined, ctx: { g: Guide; locale: Locale; example?: string; row?: Row }): string {
  if (!p) return ''
  const candidates = Array.isArray(p) ? (p as readonly Record<Locale, string>[]) : [p as Record<Locale, string>]
  for (const c of candidates) {
    let complete = true
    const text = c[ctx.locale].replace(/\{(row:)?(\w+)\}/g, (_, row: string | undefined, id: string) => {
      const v = id === 'ex' && !row ? (ctx.example ?? '') : row ? (ctx.row?.[id] ?? '').trim() : answerFor(ctx.g, id, ctx.locale)
      if (!v) complete = false
      return v
    })
    if (complete) return text
  }
  return ''
}

/** A field's example for the chosen kind of company, as one text (lines joined). */
export function exampleOf(f: Field, kind: Kind, locale: Locale, index = 0): string {
  if ((f.type === 'line' || f.type === 'text') && f.ex) return f.ex[kind][locale]
  if (f.type === 'lines' && f.ex) return f.ex[kind][index]?.[locale] ?? ''
  return ''
}

export const columnExample = (c: Column, kind: Kind, locale: Locale, index: number): string => c.ex?.[index]?.[kind][locale] ?? ''

/** The placeholder a field shows: its worked example while "show an example" is on, else its guidance. */
export function shownPlaceholder(g: Guide, f: Field, kind: Kind, locale: Locale, example: boolean, index = 0): string {
  const ex = exampleOf(f, kind, locale, index)
  if (example && ex) return ex
  return fillPlaceholder(f.placeholder, { g, locale, example: exampleOf(f, kind, locale, 0) }) || ex
}
