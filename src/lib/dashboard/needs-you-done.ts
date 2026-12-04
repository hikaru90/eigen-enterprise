/**
 * "Wartet auf dich" check-off (wish 10323d4d): a person ticks off a Needs-you item once they have
 * looked at it and answered or acknowledged it as far as they can. Ticking off only hides the item
 * for that person (dashboard.inbox_done; dashboard.inbox_undone takes it back): it never decides an
 * approval, answers a question or closes anything for anyone else.
 *
 * Only items without a close of their own get the tick: tasks (Done), reminders (Done), task
 * updates (Seen), co-workers' notices (Seen) and the owner's sharing OK keep theirs.
 * Pure (shared by the server, the registry tools and the dashboard).
 */

export const DONE_KINDS = ['approval', 'decision', 'question', 'module'] as const
export type DoneKind = (typeof DONE_KINDS)[number]

/** One item's key: `<kind>:<id>` (the id as the item's source names it). */
export const doneKey = (kind: DoneKind, id: string): string => `${kind}:${id}`

/** A module notice's id: a new failure (another `since`) or another commit comes back. */
export function moduleNoticeId(n: { kind: 'module_failed'; moduleId: string; since: string } | { kind: 'module_deploy_needs_admin'; moduleId: string; commit: string }): string {
  return n.kind === 'module_failed' ? `failed/${n.moduleId}/${n.since}` : `deploy/${n.moduleId}/${n.commit}`
}

type ModuleNoticeLike =
  | { kind: 'module_failed'; moduleId: string; since: string }
  | { kind: 'module_deploy_needs_admin'; moduleId: string; commit: string }
  | { kind: 'module_sharing' }

export type NeedsYouLists<A, D, Q, M> = {
  approvals: (A & { id: string })[]
  decisionQuestions: (D & { id: string })[]
  questionsForMe: (Q & { id: string })[]
  moduleNotices: (M & ModuleNoticeLike)[]
}

/** The Needs-you lists without the items this person ticked off. */
export function withoutDone<A, D, Q, M>(lists: NeedsYouLists<A, D, Q, M>, done: ReadonlySet<string>): NeedsYouLists<A, D, Q, M> {
  const open = (kind: DoneKind) => (item: { id: string }) => !done.has(doneKey(kind, item.id))
  return {
    approvals: lists.approvals.filter(open('approval')),
    decisionQuestions: lists.decisionQuestions.filter(open('decision')),
    questionsForMe: lists.questionsForMe.filter(open('question')),
    moduleNotices: lists.moduleNotices.filter((n) => n.kind === 'module_sharing' || !done.has(doneKey('module', moduleNoticeId(n)))),
  }
}
