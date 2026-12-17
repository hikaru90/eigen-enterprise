import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import type { GroundingFacetKey } from '$lib/server/grounding/constants'

type L = { locale?: Locale }

export const GROUNDING_QUESTION_TEMPLATE_IDS = [
  'work_where',
  'work_role',
  'commute',
  'spare_time',
  'music',
  'kids',
  'household',
  'person_disambiguation',
  'self_name_disambiguation',
  'main_project',
  'weekday_routine',
  'where_based',
] as const

export type GroundingQuestionTemplateId = (typeof GROUNDING_QUESTION_TEMPLATE_IDS)[number]

export const GROUNDING_QUESTION_TEMPLATE_ID_SET = new Set<string>(GROUNDING_QUESTION_TEMPLATE_IDS)

type GroundingQuestionTemplate = {
  facetKey: GroundingFacetKey
  requiresAnchor: boolean
  build: (anchor: string | undefined, o: L) => string | null
}

export const GROUNDING_QUESTION_TEMPLATES: Record<
  GroundingQuestionTemplateId,
  GroundingQuestionTemplate
> = {
  work_where: {
    facetKey: 'work',
    requiresAnchor: false,
    build: (anchor, o) =>
      anchor?.trim()
        ? m.grounding_q_work_where_anchor({ anchor: anchor.trim() }, o)
        : m.grounding_q_work_where({}, o),
  },
  work_role: {
    facetKey: 'work',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_work_role({}, o),
  },
  commute: {
    facetKey: 'routines',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_commute({}, o),
  },
  spare_time: {
    facetKey: 'routines',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_spare_time({}, o),
  },
  music: {
    facetKey: 'values',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_music({}, o),
  },
  kids: {
    facetKey: 'relationships',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_kids({}, o),
  },
  household: {
    facetKey: 'relationships',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_household({}, o),
  },
  person_disambiguation: {
    facetKey: 'relationships',
    requiresAnchor: true,
    build: (anchor, o) => {
      const name = anchor?.trim()
      if (!name) return null
      return m.grounding_q_person_disambiguation({ name }, o)
    },
  },
  self_name_disambiguation: {
    facetKey: 'identity',
    requiresAnchor: true,
    build: (anchor, o) => {
      const name = anchor?.trim()
      if (!name) return null
      return m.grounding_q_self_name_disambiguation({ name }, o)
    },
  },
  main_project: {
    facetKey: 'projects',
    requiresAnchor: false,
    build: (anchor, o) =>
      anchor?.trim()
        ? m.grounding_q_main_project_anchor({ anchor: anchor.trim() }, o)
        : m.grounding_q_main_project({}, o),
  },
  weekday_routine: {
    facetKey: 'routines',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_weekday_routine({}, o),
  },
  where_based: {
    facetKey: 'routines',
    requiresAnchor: false,
    build: (_, o) => m.grounding_q_where_based({}, o),
  },
}

export function buildGroundingQuestionFromTemplate(input: {
  templateId: GroundingQuestionTemplateId
  anchor?: string
  /** The person's UI language (absent = the ambient locale). */
  locale?: Locale
}): { facetKey: GroundingFacetKey; question: string } | null {
  const template = GROUNDING_QUESTION_TEMPLATES[input.templateId]
  const anchor = typeof input.anchor === 'string' ? input.anchor.trim() : ''
  if (template.requiresAnchor && anchor.length === 0) return null
  const question = template.build(anchor.length > 0 ? anchor : undefined, { locale: input.locale })?.trim()
  if (!question) return null
  return { facetKey: template.facetKey, question }
}
