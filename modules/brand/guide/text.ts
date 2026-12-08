import { filledRows, listOf, statusOf, textOf, type Guide } from './progress'
import { STEPS, type Field, type Locale, type Row } from './steps'

/** The guideline as Markdown, in the order of the process (brand.guide_get; for people and agents to read). */

const CHAPTERS: { title: Record<Locale, string>; steps: string[] }[] = [
  { title: { en: 'Who we are', de: 'Wer wir sind' }, steps: ['purpose', 'vision', 'values'] },
  { title: { en: 'Why us', de: 'Warum wir' }, steps: ['audience', 'difference', 'proof'] },
  { title: { en: 'How we speak', de: 'Wie wir sprechen' }, steps: ['personality', 'voice', 'messages'] },
  { title: { en: 'How we look', de: 'Wie wir aussehen' }, steps: ['idea', 'elements', 'rules'] },
  { title: { en: 'How to use it', de: 'Wie man ihn anwendet' }, steps: ['touchpoints', 'introduce', 'care'] },
]
/** Notes on the way to an answer: not part of the guideline. */
const NOTES = new Set(['contribution', 'impact', 'now', 'later', 'valuePool', 'benefit', 'expected', 'map', 'candidates', 'refs', 'directions', 'logo'])

function fieldText(guide: Guide, f: Field, locale: Locale): string | null {
  if (f.type === 'rows') {
    const columns = f.columns.filter((c) => c.type !== 'image')
    const cell = (r: Row, c: (typeof columns)[number]) => c.options?.find((o) => o.id === r[c.id])?.label[locale] ?? r[c.id]?.trim() ?? ''
    const rows = filledRows(guide, f.id).map((r) => columns.map((c) => (cell(r, c) ? `${c.label[locale]}: ${cell(r, c)}` : '')).filter(Boolean).join('; '))
    return rows.length > 0 ? rows.map((r) => `- ${r}`).join('\n') : null
  }
  if (f.type === 'chips') return f.options.filter((o) => listOf(guide, f.id).includes(o.id)).map((o) => o.label[locale]).join(', ') || null
  if (f.type === 'scales') {
    const now = filledRows(guide, f.id)[0]
    return now ? f.options.filter((o) => now[o.id]).map((o) => `${o.a[locale]} 1–6 ${o.b[locale]}: ${now[o.id]}`).join('\n') : null
  }
  return textOf(guide, f.id).trim() || null
}

export function guidelineMarkdown(guide: Guide, locale: Locale): string {
  const out = [`# ${textOf(guide, 'name').trim() || (locale === 'de' ? 'Ohne Namen' : 'No name yet')}`]
  for (const chapter of CHAPTERS) {
    const parts: string[] = []
    for (const id of chapter.steps) {
      const step = STEPS.find((s) => s.id === id)!
      const fields = step.fields.filter((f) => !NOTES.has(f.id)).map((f) => ({ f, text: fieldText(guide, f, locale) })).filter((x) => x.text)
      if (fields.length === 0) continue
      const state = statusOf(guide, step)
      const note = state !== 'decided' ? (locale === 'de' ? ' (noch nicht entschieden)' : ' (not decided yet)') : guide.decisions[id]?.tested === false ? (locale === 'de' ? ' (Annahme)' : ' (assumption)') : ''
      parts.push(`### ${step.title[locale]}${note}`, ...fields.map((x) => (fields.length > 1 ? `**${x.f.label[locale]}**\n${x.text}` : x.text!)))
    }
    if (parts.length > 0) out.push(`## ${chapter.title[locale]}`, ...parts)
  }
  return out.join('\n\n')
}
