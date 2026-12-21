import type { ArchivedClass } from '$lib/server/archive/types'

/** archive.law's answer: each class's period and legal basis, and whether vouchers run 10 years here. */
export type ArchiveLaw = {
  classes: Record<ArchivedClass, { years: number; basis: string }>
  financialInstitution: boolean
}
