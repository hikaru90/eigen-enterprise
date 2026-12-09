import { z } from 'zod'
import { STEPS, STEP_IDS, type Answer, type Field } from './steps'

/** What may be saved into the guideline (the page's form and the brand.guide_* tools). */

export class GuideError extends Error {
  constructor(
    readonly code: 'invalid' | 'forbidden' | 'not_found' | 'unavailable' | 'upstream',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'GuideError'
  }
}

export const GUIDE_TEXT_MAX = 2_000
export const GUIDE_LINE_MAX = 300
export const GUIDE_PICTURE_MAX_BYTES = 1_500_000
export const GUIDE_PICTURE_TYPES = ['image/webp', 'image/png', 'image/jpeg'] as const

const text = z.string().max(GUIDE_TEXT_MAX)
const uuidOrEmpty = z.union([z.literal(''), z.string().uuid()])
const oneOf = (ids: string[]) => z.string().refine((v) => v === '' || ids.includes(v), { message: `must be one of ${ids.join(', ')}` })

function schemaOf(f: Field): z.ZodType<Answer> {
  switch (f.type) {
    case 'line':
    case 'text':
    case 'pick':
      return text
    case 'member':
      return z.string().max(200)
    case 'cards':
      return oneOf(f.options.map((o) => o.id))
    case 'chips':
    case 'circle':
      return z.array(z.enum(f.options.map((o) => o.id) as [string, ...string[]])).max(f.max ?? f.options.length)
    case 'lines':
      // The form keeps an empty line while one is being written; only the filled ones count.
      return z.array(z.string().max(GUIDE_LINE_MAX)).max(f.max + 1)
    case 'scales':
      return z.array(z.partialRecord(z.enum(f.options.map((o) => o.id) as [string, ...string[]]), z.enum(['1', '2', '3', '4', '5', '6']))).max(1) as unknown as z.ZodType<Answer>
    case 'image':
      return uuidOrEmpty
    case 'map':
      return z.array(z.object({ name: text, x: z.string().regex(/^\d{1,3}$/), y: z.string().regex(/^\d{1,3}$/) }).strict()).max(6) as unknown as z.ZodType<Answer>
    case 'rows': {
      const shape = Object.fromEntries(
        f.columns.map((c) => [
          c.id,
          (c.type === 'image' ? uuidOrEmpty : c.type === 'color' ? z.union([z.literal(''), z.string().regex(/^#[0-9a-f]{6}$/i)]) : c.type === 'select' ? oneOf((c.options ?? []).map((o) => o.id)) : text).optional(),
        ]),
      )
      return z.array(z.object(shape).strict()).max(f.max) as unknown as z.ZodType<Answer>
    }
  }
}

/** Field id → what it may hold. The position map keeps the names of its axes beside its points. */
const FIELD_SCHEMAS: Record<string, z.ZodType<Answer>> = {
  ...Object.fromEntries(STEPS.flatMap((s) => s.fields).map((f) => [f.id, schemaOf(f)])),
  mapAxes: z.array(z.object({ left: text.optional(), right: text.optional(), top: text.optional(), bottom: text.optional() }).strict()).max(1) as unknown as z.ZodType<Answer>,
}

export const GUIDE_FIELD_IDS = Object.keys(FIELD_SCHEMAS)
/** The step a field belongs to. */
export const stepOfField = (fieldId: string): string => STEPS.find((s) => s.fields.some((f) => f.id === fieldId))?.id ?? 'difference'

/**
 * Step ids of an earlier version, still accepted so callers of the core contract keep working
 * (removing one is a breaking change: contracts/deprecations.ts, major bump): v0.5.72's
 * "Who we are" is now 1.1 "What, how, why".
 */
export const RETIRED_STEP_IDS: Readonly<Record<string, string>> = { us: 'golden' }
/** The current id for a step id a caller gave. */
export const currentStepId = (id: string): string => RETIRED_STEP_IDS[id] ?? id
export const stepIdSchema = z.enum([...STEP_IDS, ...Object.keys(RETIRED_STEP_IDS)] as [string, ...string[]])
const todayStepIds = STEPS.filter((s) => s.today).map((s) => s.id)

export const guideSaveSchema = z
  .object({
    answers: z.record(z.string(), z.unknown()).optional(),
    today: z.partialRecord(z.enum(todayStepIds as [string, ...string[]]), z.object({ text, verdict: z.enum(['', 'keep', 'sharpen', 'replace']) }).strict()).optional(),
    confirmed: z.partialRecord(stepIdSchema, z.boolean()).optional(),
  })
  .strict()
  .refine((v) => v.answers || v.today || v.confirmed, { message: 'Nothing to save: give answers, today or confirmed.' })
  .transform((v, ctx) => {
    const answers: Record<string, Answer> = {}
    for (const [id, value] of Object.entries(v.answers ?? {})) {
      const schema = FIELD_SCHEMAS[id]
      if (!schema) {
        ctx.addIssue({ code: 'custom', path: ['answers', id], message: `is not a field of the brand guideline (${GUIDE_FIELD_IDS.join(', ')})` })
        continue
      }
      const parsed = schema.safeParse(value)
      if (parsed.success) answers[id] = parsed.data
      else ctx.addIssue({ code: 'custom', path: ['answers', id, ...(parsed.error.issues[0]?.path ?? [])], message: parsed.error.issues[0]?.message ?? 'is not valid' })
    }
    return { answers, today: v.today ?? {}, confirmed: Object.fromEntries(Object.entries(v.confirmed ?? {}).map(([id, on]) => [currentStepId(id), on])) }
  })
export type GuidePatch = z.output<typeof guideSaveSchema>
