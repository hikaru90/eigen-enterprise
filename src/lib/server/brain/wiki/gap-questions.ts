import type { WikiGap } from './decision-kinds'
import { and, arrayContains, eq, inArray } from 'drizzle-orm'
import { doneKey } from '$lib/dashboard/needs-you-done'
import type { AppDatabase } from '$lib/server/db/context'
import { dashboardDone } from '$lib/server/db/dashboard-done.schema'
import { teamQuestionAnswers, teamQuestions } from '$lib/server/db/team-questions.schema'

/**
 * Which data gaps the nightly lint may put to a person (./lint.ts). The lint runs every night and
 * finds gaps every night; a person must not get questions every night for it:
 * - a page is asked about once, whatever the gap, and so is its title: a page written again under
 *   another slug, or a second page of the same name, is the same subject to the person asked;
 * - a person with an unanswered question of the lint's gets no further one (ticked off in Needs you
 *   counts as settled, like answered and closed);
 * - a person gets at most GAP_QUESTIONS_PER_WEEK in any seven days.
 * What was asked is read from the questions themselves (the asker's, tagged GAP_QUESTION_TAG).
 */

export const GAP_QUESTION_TAG = 'company-knowledge'
export const GAP_QUESTIONS_PER_WEEK = 3
const WEEK_MS = 7 * 86_400_000

export const GAP_QUESTION: Record<Exclude<WikiGap, 'none'>, (title: string) => string> = {
  owner: (t) => `Who owns “${t}” now?`,
  outcome: (t) => `What came out of “${t}”?`,
  status: (t) => `Where does “${t}” stand right now?`,
}

export type GapQuestionBook = {
  /** A question about a page of this title was asked before. */
  askedAbout(title: string): boolean
  /** The person may get one (more) question now. */
  mayAsk(userId: string): boolean
  /** Counts a question just asked. */
  asked(userId: string, title: string): void
}

/** As questions.ask stores a text (askQuestion): inner whitespace collapsed. */
const stored = (text: string) => text.replace(/\s+/g, ' ').trim()
const textsAbout = (title: string) => Object.values(GAP_QUESTION).map((q) => stored(q(title)))

export async function loadGapQuestions(db: AppDatabase, askerId: string | null, now: Date): Promise<GapQuestionBook> {
  const questions = askerId
    ? await db
        .select()
        .from(teamQuestions)
        .where(and(eq(teamQuestions.authorId, askerId), arrayContains(teamQuestions.tags, [GAP_QUESTION_TAG])))
    : []
  const open = questions.filter((q) => q.status === 'open')
  const settled = new Set<string>()
  if (open.length) {
    const answers = await db
      .select({ questionId: teamQuestionAnswers.questionId, authorId: teamQuestionAnswers.authorId })
      .from(teamQuestionAnswers)
      .where(inArray(teamQuestionAnswers.questionId, open.map((q) => q.id)))
    for (const a of answers) settled.add(`${a.authorId} ${doneKey('question', a.questionId)}`)
    const ticked = await db
      .select({ userId: dashboardDone.userId, key: dashboardDone.itemKey })
      .from(dashboardDone)
      .where(inArray(dashboardDone.itemKey, open.map((q) => doneKey('question', q.id))))
    for (const t of ticked) settled.add(`${t.userId} ${t.key}`)
  }
  const texts = new Set(questions.map((q) => q.text))
  const waiting = new Set(open.flatMap((q) => q.audienceUserIds.filter((u) => !settled.has(`${u} ${doneKey('question', q.id)}`))))
  const recent = new Map<string, number>()
  const count = (userId: string) => recent.set(userId, (recent.get(userId) ?? 0) + 1)
  for (const q of questions) if (now.getTime() - q.createdAt.getTime() < WEEK_MS) q.audienceUserIds.forEach(count)
  return {
    askedAbout: (title) => textsAbout(title).some((t) => texts.has(t)),
    mayAsk: (userId) => !waiting.has(userId) && (recent.get(userId) ?? 0) < GAP_QUESTIONS_PER_WEEK,
    asked(userId, title) {
      count(userId)
      for (const t of textsAbout(title)) texts.add(t)
    },
  }
}
