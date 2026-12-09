import { filledRows, labelsOf, listOf, statusOf, textOf, type Guide } from './progress'
import { PILLARS, STEPS, stepById, type Field, type Locale, type PillarId, type Row, type Step } from './steps'

/**
 * The guideline as Markdown, in the order of the process (brand.guide_get; for people and agents
 * to read). Each decided statement comes with the thinking pages that feed it (what was written and
 * circled there), so an agent reads the reasons, not only the sentences.
 */

const CHAPTERS: { pillar: PillarId; steps: string[] }[] = [
  { pillar: 'core', steps: ['purpose', 'vision', 'values'] },
  { pillar: 'positioning', steps: ['audience', 'difference', 'proof'] },
  { pillar: 'persona', steps: ['personality', 'voice', 'messages'] },
  { pillar: 'show', steps: ['idea', 'elements', 'rules'] },
  { pillar: 'use', steps: ['touchpoints', 'introduce', 'care'] },
]
/** Notes on the way to an answer (the blanks of a sentence, ideas to pick from): not part of the guideline. */
const NOTES = new Set(['contribution', 'impact', 'visionFrame', 'visionIdeal', 'visionBe', 'category', 'benefit', 'expected', 'map', 'candidates', 'refs', 'directions', 'logo'])

function fieldText(guide: Guide, f: Field, locale: Locale): string | null {
  if (f.type === 'rows') {
    const columns = f.columns.filter((c) => c.type !== 'image')
    const cell = (r: Row, c: (typeof columns)[number]) => c.options?.find((o) => o.id === r[c.id])?.label[locale] ?? r[c.id]?.trim() ?? ''
    const rows = filledRows(guide, f.id).map((r) => columns.map((c) => (cell(r, c) ? `${c.label[locale]}: ${cell(r, c)}` : '')).filter(Boolean).join('; '))
    return rows.length > 0 ? rows.map((r) => `- ${r}`).join('\n') : null
  }
  if (f.type === 'chips' || f.type === 'circle') return labelsOf(guide, f, locale).join(', ') || null
  if (f.type === 'lines') return listOf(guide, f.id).map((v) => `- ${v.trim()}`).join('\n') || null
  if (f.type === 'scales') {
    const now = filledRows(guide, f.id)[0]
    return now ? f.options.filter((o) => now[o.id]).map((o) => `${o.a[locale]} 1–6 ${o.b[locale]}: ${now[o.id]}`).join('\n') : null
  }
  if (f.type === 'cards' || f.type === 'member' || f.type === 'image' || f.type === 'map') return null
  return textOf(guide, f.id).trim() || null
}

function fieldsText(guide: Guide, step: Step, locale: Locale, notes: boolean): { f: Field; text: string }[] {
  return step.fields
    .filter((f) => notes || !NOTES.has(f.id))
    .map((f) => ({ f, text: fieldText(guide, f, locale) }))
    .filter((x): x is { f: Field; text: string } => x.text !== null)
}


export function guidelineMarkdown(guide: Guide, locale: Locale): string {
  const out = [`# ${textOf(guide, 'name').trim() || (locale === 'de' ? 'Ohne Namen' : 'No name yet')}`]
  const label = (f: Field) => f.label[locale]
  for (const chapter of CHAPTERS) {
    const parts: string[] = []
    for (const id of chapter.steps) {
      const step = stepById(id)
      const fields = fieldsText(guide, step, locale, false)
      // The thinking pages behind this statement (Brand Core: 1.1–1.3 behind the purpose, …).
      const behind = STEPS.filter((s) => s.thinking && s.feeds === id)
        .map((s) => ({ s, fields: fieldsText(guide, s, locale, true) }))
        .filter((x) => x.fields.length > 0)
      if (fields.length === 0 && behind.length === 0) continue
      const state = statusOf(guide, step)
      const note = state !== 'decided' ? (locale === 'de' ? ' (noch nicht entschieden)' : ' (not decided yet)') : guide.decisions[id]?.tested === false ? (locale === 'de' ? ' (Annahme)' : ' (assumption)') : ''
      parts.push(`### ${step.title[locale]}${fields.length > 0 ? note : ''}`, ...fields.map((x) => (fields.length > 1 ? `**${label(x.f)}**\n${x.text}` : x.text)))
      for (const { s, fields: notes } of behind) {
        parts.push(`#### ${s.number ? `${s.number} ` : ''}${s.title[locale]}`, ...notes.map((x) => `**${label(x.f)}**\n${x.text}`))
      }
    }
    if (parts.length > 0) out.push(`## ${PILLARS.find((p) => p.id === chapter.pillar)!.title[locale]}`, ...parts)
  }
  return out.join('\n\n')
}

