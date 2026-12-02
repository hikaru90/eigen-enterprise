import type { PatternGraph } from './pattern-graph'

/**
 * What memory.patterns returns (client-safe): the brain's patterns across the person's own
 * recent thoughts — an insight sentence and up to 5 patterns, each with the thoughts it cites
 * and its slice of the knowledge graph. status 'empty': nothing readable was captured in the
 * window (no model call). Written once per person per UTC day.
 */
export type BrainPattern = {
  title: string
  distillation: string
  thoughtIds: string[]
  graph: PatternGraph
}

export type BrainPatternsView =
  | {
      status: 'ok'
      day: string
      createdAt: string
      windowDays: number
      insight: string
      patterns: BrainPattern[]
      thoughtPreviews: Array<{ id: string; summary: string }>
    }
  | { status: 'empty'; day: string; windowDays: number }
