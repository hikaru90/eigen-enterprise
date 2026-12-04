import { LIGHTNING_DECK_MAX_CARDS, type LightningKind } from '$lib/memory/lightning'

/**
 * Which cards a deck holds and in what order — structure only, no meaning decided here
 * (eigenMesh NOW-4, reshaped for the decision-shape rule): the kind follows from the item's
 * state, the order from age and a fixed round robin (an action first when one exists, then
 * loose tasks and stuck projects mixed, never more than two chores in a row).
 */

export type LightningTaskCandidate = {
  thoughtId: string
  title: string
  createdAt: string
  project: { id: string; label: string } | null
}

export type LightningProjectCandidate = {
  id: string
  label: string
  createdAt?: string | null
  targetDate: string | null
}

export type LightningPlanItem =
  | { ref: string; kind: 'do' | 'sort'; task: LightningTaskCandidate }
  | { ref: string; kind: 'unblock'; project: LightningProjectCandidate }

export const LIGHTNING_PER_KIND = 4

const oldestFirst = (a: LightningTaskCandidate, b: LightningTaskCandidate) => a.createdAt.localeCompare(b.createdAt)

export function planLightningDeck(input: {
  tasks: readonly LightningTaskCandidate[]
  /** Active, non-system projects with no open task and no next action. */
  stuckProjects: readonly LightningProjectCandidate[]
  /** Thought / project ids hidden right now (Not now, Keep). */
  hidden: ReadonlySet<string>
}): LightningPlanItem[] {
  const visible = input.tasks.filter((t) => !input.hidden.has(t.thoughtId))
  const queues: Record<LightningKind, LightningPlanItem[]> = {
    do: visible
      .filter((t) => t.project)
      .sort(oldestFirst)
      .slice(0, LIGHTNING_PER_KIND)
      .map((task) => ({ ref: `t:${task.thoughtId}`, kind: 'do' as const, task })),
    sort: visible
      .filter((t) => !t.project)
      .sort(oldestFirst)
      .slice(0, LIGHTNING_PER_KIND)
      .map((task) => ({ ref: `t:${task.thoughtId}`, kind: 'sort' as const, task })),
    unblock: input.stuckProjects
      .filter((p) => !input.hidden.has(p.id))
      .slice(0, LIGHTNING_PER_KIND)
      .map((project) => ({ ref: `p:${project.id}`, kind: 'unblock' as const, project })),
  }
  const order: LightningKind[] = ['do', 'sort', 'unblock']
  const deck: LightningPlanItem[] = []
  while (deck.length < LIGHTNING_DECK_MAX_CARDS && order.some((k) => queues[k].length > 0)) {
    for (const kind of order) {
      const next = queues[kind].shift()
      if (next) deck.push(next)
    }
  }
  return deck.slice(0, LIGHTNING_DECK_MAX_CARDS)
}
