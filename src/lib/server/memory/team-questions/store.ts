/**
 * Team questions: the store port (live: db-store.ts over migration 0183,
 * company-level tables; tests: memory-store.ts). The store filters by the
 * structural audience match (the viewer's id and groups); the rules — who may
 * ask, answer, close — live in service.ts.
 */

export type QuestionStatus = 'open' | 'closed'
/** 'system' = the company brain asked it (the nightly wiki lint, migration 0263); questions only, never answers. */
export type QuestionVia = 'person' | 'assistant' | 'system'
/** Answers are always written by a person or their assistant. */
export type AnswerVia = Exclude<QuestionVia, 'system'>

export type TeamQuestion = {
  id: string
  authorId: string
  text: string
  tags: string[]
  audienceKind: 'company' | 'chosen'
  audienceGroupIds: string[]
  audienceUserIds: string[]
  status: QuestionStatus
  createdVia: QuestionVia
  createdAt: Date
  updatedAt: Date
  closedAt: Date | null
}

export type TeamQuestionAnswer = {
  id: string
  questionId: string
  authorId: string
  body: string
  createdVia: AnswerVia
  createdAt: Date
  /** When its author last changed the text; null = never edited. */
  editedAt: Date | null
}

/** Who reads: the person and the groups they are in right now. */
export type QuestionViewer = { userId: string; groupIds: string[] }

/** Wish 8581d484 (Ony): only a person asks a question to members. */
export const ONLY_PEOPLE_ASK = 'Questions to members are asked by people only; the company brain and AI co-workers do not ask them.'

export type TeamQuestionStore = {
  insert(question: TeamQuestion): Promise<void>
  get(id: string): Promise<TeamQuestion | null>
  /** Questions the viewer asked or is in the audience of, newest first. */
  listVisible(viewer: QuestionViewer): Promise<TeamQuestion[]>
  /** Adds the answer while the question is open; null when it is gone or closed. */
  addAnswer(answer: TeamQuestionAnswer): Promise<TeamQuestion | null>
  /** One answer by id; null when there is none. */
  getAnswer(id: string): Promise<TeamQuestionAnswer | null>
  /** Replaces an answer's text while its question is open; null when the answer is gone or the question closed. */
  editAnswer(id: string, body: string, at: Date): Promise<TeamQuestionAnswer | null>
  /** The open questions the company brain asked (createdVia 'system'; wish 8581d484 closes them). */
  listOpenFromBrain(): Promise<TeamQuestion[]>
  /** Closes an open question; null when it is gone or already closed. */
  close(id: string, at: Date): Promise<TeamQuestion | null>
  /** Deletes the question; its answers and answer thoughts go with it (ON DELETE CASCADE). False when it was gone. */
  delete(id: string): Promise<boolean>
  /** The answers of these questions, oldest first. */
  answers(questionIds: string[]): Promise<TeamQuestionAnswer[]>
}

/** The structural audience match both stores apply (and the service re-checks on get). */
export function inAudience(q: TeamQuestion, viewer: QuestionViewer): boolean {
  if (q.authorId === viewer.userId) return true
  if (q.audienceKind === 'company') return true
  if (q.audienceUserIds.includes(viewer.userId)) return true
  return q.audienceGroupIds.some((g) => viewer.groupIds.includes(g))
}
