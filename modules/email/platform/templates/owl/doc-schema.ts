import { z } from 'zod'
import { OWL_SLOT_TYPES } from './format'
import { OWL_DOC_VERSION, type OwlDoc } from './studio'

/**
 * The stored shape of an email built in the builder (template format `owl`):
 * checked strictly on every save, so a broken doc is refused with the reason
 * instead of being quietly trimmed (studio.ts parseOwlDoc is the lenient
 * client-side reader).
 */
export const owlSectionSchema = z
  .object({
    id: z.string().min(1).max(200),
    key: z.string().max(200),
    label: z.string().max(200),
    html: z.string().min(1, 'A section has no HTML.'),
  })
  .strict()

export const owlDocSchema = z
  .object({
    owl: z.literal(OWL_DOC_VERSION),
    shell: z.string().includes('owl:sections', { message: 'The shell needs the <!--owl:sections--> anchor where the sections go.' }),
    sections: z.array(owlSectionSchema).max(200),
    preheader: z.string().max(500).optional(),
    slotValues: z.record(z.string(), z.union([z.string(), z.boolean()])),
  })
  .strict()
  .refine((d) => new Set(d.sections.map((s) => s.id)).size === d.sections.length, {
    message: 'Two sections share one id.',
    path: ['sections'],
  })

/** The slot types a section may declare (for tool summaries). */
export const OWL_SLOT_TYPE_LIST = OWL_SLOT_TYPES.join(', ')

/** Reads a stored body; the error names what is wrong. */
export function readOwlDoc(body: string): { ok: true; doc: OwlDoc } | { ok: false; reason: string } {
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return { ok: false, reason: 'The email builder document is not valid JSON.' }
  }
  const parsed = owlDocSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      reason: parsed.error.issues.map((i) => `${i.path.join('.') || 'doc'}: ${i.message}`).join('; '),
    }
  }
  return { ok: true, doc: parsed.data }
}
