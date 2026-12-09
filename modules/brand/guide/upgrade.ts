import type { Answer } from './steps'

/**
 * Answers written in an earlier version of the guideline, read into the current one
 * (plan/phase-brand-process.md §6). Fields whose meaning stayed keep their id and need nothing:
 * `what` and `known` (now under WHAT in 1.1), `contribution`, `impact`, `purpose`, `now`, `later`
 * (five years), `vision`, `valuePool` (the earlier 20 values stay listed while circled), `values`
 * (same columns; up to five rows now). Where an earlier answer seeds a new field, it is copied
 * when the guideline is read; nothing is removed, and nothing is written until the person saves.
 */
export function upgradeAnswers(answers: Record<string, Answer>): Record<string, Answer> {
  const out = { ...answers }
  // v0.5.72 asked for one contribution ("We …"); 1.1 collects contributions as lines and offers them for the blank.
  const one = typeof out.contribution === 'string' ? out.contribution.trim() : ''
  if (one && out.contributions === undefined) out.contributions = [one]
  return out
}
