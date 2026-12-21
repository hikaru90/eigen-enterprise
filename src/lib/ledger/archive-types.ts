import type { ArchivedClass } from '$lib/server/archive/types'

/** archive.law's answer: each class's period and legal basis, and whether vouchers run 10 years here. */
export type ArchiveLaw = {
  classes: Record<ArchivedClass, { years: number; basis: string }>
  financialInstitution: boolean
}

/** What archive.law answers: one row per class (years as they apply here, the law's own years, the basis). */
export type LawAnswer = {
  financialInstitution: boolean
  classes: { retentionClass: ArchivedClass; years: number; lawYears: number; basis: string }[]
}

/** archive.law's rows, keyed by class, as the pages read them. */
export const lawByClass = (a: LawAnswer): ArchiveLaw => ({
  financialInstitution: a.financialInstitution,
  classes: Object.fromEntries(a.classes.map((c) => [c.retentionClass, { years: c.years, basis: c.basis }])) as ArchiveLaw['classes'],
})
