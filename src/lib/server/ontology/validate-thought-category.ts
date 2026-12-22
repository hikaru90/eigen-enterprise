import type { ResolvedThoughtOntologyKind } from './classify-thought-category'
/**
 * The thought category shape shared by capture, preview and edit.
 *
 * Single type axis: `thought.category` is the only classified type label, and it is always an
 * active thought_category ontology kind — decided by Clef from the offered set
 * (memory.thought_category, resolveThoughtCategory) or chosen by the person. There is no LLM
 * category output to repair anymore (wish bb238b3f).
 */

export class InvalidThoughtCategoryError extends Error {
  readonly raw: string
  constructor(raw: string) {
    super(`Invalid thought category "${raw}" — not an active thought_category ontology kind`)
    this.name = 'InvalidThoughtCategoryError'
    this.raw = raw
  }
}

export function isInvalidThoughtCategoryError(e: unknown): e is InvalidThoughtCategoryError {
  return e instanceof InvalidThoughtCategoryError || (e instanceof Error && e.name === 'InvalidThoughtCategoryError')
}

export type ResolvedThoughtCategory = ResolvedThoughtOntologyKind & {
  /** Legacy: set on previews stored before Clef decided categories. */
  repairedFrom?: string
}
