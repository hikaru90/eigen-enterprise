import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import { aFormerMember } from '$lib/members/former-member'
import type { PrivacyReader } from '$lib/server/privacy/rule'
import { inAudience, ONLY_PEOPLE_ASK, type QuestionStatus, type QuestionVia, type QuestionViewer, type TeamQuestion, type TeamQuestionStore } from './store'

/**
 * Team questions (Contribute 057cd4d5, Ony): "where do I put questions for
 * the staff that they read short and crisp and answer — not the chat". A
 * member puts a one-line question to the whole company or to chosen groups
 * and people, with free tags (categories, topics); the audience finds it in
 * Memory › Questions (open for them until they answered) and answers inline.
 *
 * Not Memory: Memory is private per person; a question is a company-level
 * record (migration 0183) its asker and its audience read. Group membership is
 * read when the question is read, so someone who joins Sales later sees what
 * was asked of Sales. Only the asker closes a question; a closed one keeps its
 * answers and takes no new ones. People come from the company's members (the
 * directory), never from contacts.
 *
 * Tags are the asker's own words, normalised structurally (trim, spaces, a
 * leading #, lower case) — no model reads them and none is suggested: the
 * page autocompletes from the tags already in use (listQuestionTags).
 */

export type QuestionPerson = { id: string; name: string }

export type QuestionDirectory = {
  get(id: string): Promise<QuestionPerson | null>
  list(): Promise<QuestionPerson[]>
  /** A removed member's label ("Former member" (no name kept: GDPR, wish f3bd0f54), Contribute 81f2b4a7); null = not one. Display only. */
  formerName(id: string): Promise<string | null>
  /** Privacy mode for one viewer ($lib/server/privacy): names on questions and the audience picker go through it. */
  privacy: PrivacyReader
}

export type QuestionGroup = { id: string; name: string; memberIds: string[] }

/**
 * An answer as brain knowledge (Contribute 057cd4d5 follow-up): the question and its
 * answer go into the answerer's company brain as one thought linked to the question, so
 * the assistant retrieves it. The thought is readable by exactly who reads the question
 * (its audience, drizzle/0203) — never wider.
 */
export type AnswerKnowledge = {
  questionId: string
  answerId: string
  answererId: string
  via: QuestionVia
  question: string
  answer: string
}

export type TeamQuestionBrain = {
  rememberAnswer(a: AnswerKnowledge): Promise<{ thoughtId: string }>
}

export type TeamQuestionDeps = {
  store: TeamQuestionStore
  brain: TeamQuestionBrain
  directory: QuestionDirectory
  groups: { list(): Promise<QuestionGroup[]> }
  /**
   * Tells one person asked a new question (wish 3c1481b9: colleagues should not
   * have to check Memory › Questions to see one). Live: web push when they turned
   * it on (like assigned tasks). A failed push is logged and never fails the ask.
   */
  notify: (userId: string, n: QuestionNotification) => Promise<void>
  /** The recipient's UI language for the notification's words (live: their own, else the company's); absent = the ambient locale. */
  localeOf?: (userId: string) => Promise<Locale>
  /**
   * Takes the question's notification (tag) off one person's devices: they answered it, or it was
   * closed or deleted. Live: a clear push (as reminders do). A failed withdrawal is logged and never
   * fails the answer, close or delete. The bell needs nothing: it reads open questions live.
   */
  withdraw: (userId: string, tag: string) => Promise<void>
  /** The person is an owner or admin (they may delete any question, wish 58fe92b1). */
  isAdmin: (userId: string) => Promise<boolean>
  now?: () => Date
  newId?: () => string
}

export type QuestionNotification = { title: string; body: string; url: string; tag: string }

/** Who acts: the person themself, or their assistant on their word in chat. */
export type QuestionActor = { userId: string; via: QuestionVia }

export type QuestionAudienceInput = { kind: 'company' } | { kind: 'chosen'; groupIds: string[]; userIds: string[] }

export type TeamQuestionView = {
  id: string
  text: string
  tags: string[]
  audience: { kind: 'company' | 'chosen'; groups: Array<{ id: string; name: string }>; people: QuestionPerson[] }
  status: QuestionStatus
  createdVia: QuestionVia
  createdAt: string
  closedAt: string | null
  author: QuestionPerson
  /** mine = the viewer wrote it (they may edit it while the question is open); editedAt = last changed by its author, null = never. */
  answers: Array<{ id: string; author: QuestionPerson; text: string; createdVia: QuestionVia; at: string; editedAt: string | null; mine: boolean }>
  /** The viewer asked it (never true for a question the company brain asked). */
  mine: boolean
  /** The company brain asked it (createdVia 'system'): shown as such, never as the owner it runs as. */
  askedByBrain: boolean
  /** The viewer may delete it (deleteQuestion's rule). */
  canDelete: boolean
  /** The viewer answered it at least once. */
  answeredByMe: boolean
  /** Open, asked of the viewer by someone else, not answered by them yet. */
  forMe: boolean
}

/** withPerson: a member id — only questions one of the two asked the other by name (author + named person; groups and the company do not count). */
export type QuestionFilter = { tag?: string; status?: QuestionStatus | 'all'; forMe?: boolean; withPerson?: string }

export class TeamQuestionError extends Error {
  constructor(
    readonly code: 'invalid' | 'not_found' | 'forbidden' | 'conflict' | 'brain_failed',
    message: string,
  ) {
    super(message)
    this.name = 'TeamQuestionError'
  }
}

export const QUESTIONS_URL = '/m/memory/questions'
/** Where a notification about one question opens: the person's open questions, scrolled to that one. */
export const questionHref = (id: string) => `${QUESTIONS_URL}?for=me#question-${id}`
/** The asker shown for a question the company brain asked (the UI translates it via askedByBrain). */
/** The author's name on a question the company brain asked, in the reader's language. */
export const companyBrainName = (locale?: Locale): string => m.questions_company_brain_author({}, { locale })
export const COMPANY_BRAIN_ID = 'company-brain'
export { ONLY_PEOPLE_ASK }
export const QUESTION_MAX = 500
export const ANSWER_MAX = 4000
export const TAG_MAX = 40
export const TAGS_MAX = 8

const nowOf = (d: TeamQuestionDeps) => (d.now ? d.now() : new Date())
const newIdOf = (d: TeamQuestionDeps) => (d.newId ? d.newId() : crypto.randomUUID())

/** One tag as stored: trimmed, inner whitespace collapsed, a leading # dropped, lower case. */
function normaliseTag(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().replace(/^#+/, '').trim().toLowerCase()
}

/** The asker's tags as stored: normalised, empty ones dropped, duplicates once, at most TAGS_MAX. */
export function normaliseTags(raw: readonly string[]): string[] {
  const tags: string[] = []
  for (const r of raw) {
    const tag = normaliseTag(r)
    if (!tag) continue
    if (tag.length > TAG_MAX) throw new TeamQuestionError('invalid', `Keep a tag under ${TAG_MAX} characters.`)
    if (!tags.includes(tag)) tags.push(tag)
  }
  if (tags.length > TAGS_MAX) throw new TeamQuestionError('invalid', `A question takes at most ${TAGS_MAX} tags.`)
  return tags
}

async function viewerOf(d: TeamQuestionDeps, userId: string, groups?: QuestionGroup[]): Promise<QuestionViewer> {
  const all = groups ?? (await d.groups.list())
  return { userId, groupIds: all.filter((g) => g.memberIds.includes(userId)).map((g) => g.id) }
}

async function requireMember(d: TeamQuestionDeps, userId: string): Promise<QuestionPerson> {
  const me = await d.directory.get(userId)
  if (!me) throw new TeamQuestionError('forbidden', 'Only members of this company ask and answer team questions.')
  return me
}

/** Turns rows into views for one viewer; names are looked up once per call. */
async function views(d: TeamQuestionDeps, viewer: QuestionViewer, questions: TeamQuestion[], groups: QuestionGroup[]): Promise<TeamQuestionView[]> {
  if (questions.length === 0) return []
  const answers = await d.store.answers(questions.map((q) => q.id))
  const names = new Map<string, Promise<QuestionPerson>>()
  const privacy = await d.directory.privacy(viewer.userId)
  const personOf = (id: string) => {
    let p = names.get(id)
    if (!p) {
      p = d.directory
        .get(id)
        .then(async (m) => (m ? privacy.maskPerson({ id: m.id, name: m.name }) : { id, name: (await d.directory.formerName(id)) ?? aFormerMember() }))
      names.set(id, p)
    }
    return p
  }
  const groupName = new Map(groups.map((g) => [g.id, g.name]))
  const admin = await d.isAdmin(viewer.userId)
  return Promise.all(
    questions.map(async (q) => {
      const own = answers.filter((a) => a.questionId === q.id)
      const answeredByMe = own.some((a) => a.authorId === viewer.userId)
      const askedByBrain = q.createdVia === 'system'
      const mine = q.authorId === viewer.userId && !askedByBrain
      return {
        id: q.id,
        text: q.text,
        tags: [...q.tags],
        audience: {
          kind: q.audienceKind,
          // A group deleted since the question was asked is left out (its members no longer match it either).
          groups: q.audienceGroupIds.flatMap((id) => (groupName.has(id) ? [{ id, name: groupName.get(id)! }] : [])),
          people: await Promise.all(q.audienceUserIds.map(personOf)),
        },
        status: q.status,
        createdVia: q.createdVia,
        createdAt: q.createdAt.toISOString(),
        closedAt: q.closedAt ? q.closedAt.toISOString() : null,
        author: askedByBrain ? { id: COMPANY_BRAIN_ID, name: companyBrainName() } : await personOf(q.authorId),
        answers: await Promise.all(
          own.map(async (a) => ({ id: a.id, author: await personOf(a.authorId), text: a.body, createdVia: a.createdVia,
            at: a.createdAt.toISOString(),
            editedAt: a.editedAt ? a.editedAt.toISOString() : null,
            mine: a.authorId === viewer.userId,
          })),
        ),
        mine,
        askedByBrain,
        canDelete: mayDelete(q, viewer.userId, admin, groups),
        answeredByMe,
        forMe: q.status === 'open' && !mine && !answeredByMe,
      }
    }),
  )
}

/** A question the person may read (asker or audience); anyone else gets "not found". */
async function visible(d: TeamQuestionDeps, userId: string, id: string): Promise<{ q: TeamQuestion; viewer: QuestionViewer; groups: QuestionGroup[] }> {
  const groups = await d.groups.list()
  const viewer = await viewerOf(d, userId, groups)
  const q = await d.store.get(id)
  if (!q || !inAudience(q, viewer)) throw new TeamQuestionError('not_found', 'Question not found.')
  return { q, viewer, groups }
}

async function one(d: TeamQuestionDeps, viewer: QuestionViewer, q: TeamQuestion, groups: QuestionGroup[]): Promise<TeamQuestionView> {
  const [v] = await views(d, viewer, [q], groups)
  return v!
}

export async function askQuestion(
  d: TeamQuestionDeps,
  actor: QuestionActor,
  input: { text: string; tags: readonly string[]; audience: QuestionAudienceInput },
): Promise<TeamQuestionView> {
  // Wish 8581d484 (Ony): questions to members are people asking people. The company brain (and any
  // other machine) never asks one; its old questions stay readable until closed (closeBrainQuestions).
  if (actor.via === 'system') throw new TeamQuestionError('forbidden', ONLY_PEOPLE_ASK)
  await requireMember(d, actor.userId)
  const text = input.text.replace(/\s+/g, ' ').trim()
  if (!text) throw new TeamQuestionError('invalid', 'Write the question.')
  if (text.length > QUESTION_MAX) throw new TeamQuestionError('invalid', `Keep the question short: at most ${QUESTION_MAX} characters.`)
  const tags = normaliseTags(input.tags)
  const groups = await d.groups.list()
  let groupIds: string[] = []
  let userIds: string[] = []
  if (input.audience.kind === 'chosen') {
    groupIds = [...new Set(input.audience.groupIds)]
    userIds = [...new Set(input.audience.userIds)]
    if (groupIds.length + userIds.length === 0)
      throw new TeamQuestionError('invalid', 'Pick at least one group or person, or ask the whole company.')
    const unknownGroup = groupIds.find((id) => !groups.some((g) => g.id === id))
    if (unknownGroup) throw new TeamQuestionError('invalid', `No such group: ${unknownGroup} (members.group_list).`)
    for (const id of userIds) {
      if (!(await d.directory.get(id)))
        throw new TeamQuestionError('invalid', `${id} is not a member of this company. Pick a member (members.list), not a contact.`)
    }
  }
  const at = nowOf(d)
  const question: TeamQuestion = {
    id: newIdOf(d),
    authorId: actor.userId,
    text,
    tags,
    audienceKind: input.audience.kind,
    audienceGroupIds: groupIds,
    audienceUserIds: userIds,
    status: 'open',
    createdVia: actor.via,
    createdAt: at,
    updatedAt: at,
    closedAt: null,
  }
  await d.store.insert(question)
  const view = await one(d, await viewerOf(d, actor.userId, groups), question, groups)
  await notifyAudience(d, question, groups, view.author.name)
  return view
}

/** Every person the question is asked of, once, never the asker. */
async function audienceIds(d: TeamQuestionDeps, q: TeamQuestion, groups: QuestionGroup[]): Promise<string[]> {
  const ids =
    q.audienceKind === 'company'
      ? (await d.directory.list()).map((p) => p.id)
      : [...groups.filter((g) => q.audienceGroupIds.includes(g.id)).flatMap((g) => g.memberIds), ...q.audienceUserIds]
  // The company brain runs under the owner's id: a brain question put to the owner still reaches them.
  return [...new Set(ids)].filter((id) => q.createdVia === 'system' || id !== q.authorId)
}

const questionTag = (q: TeamQuestion) => `question-${q.id}`

async function withdrawFrom(d: TeamQuestionDeps, q: TeamQuestion, userIds: readonly string[]): Promise<void> {
  const tag = questionTag(q)
  for (const userId of userIds) {
    try {
      await d.withdraw(userId, tag)
    } catch (err) {
      console.error('[team-questions] withdrawing the notification failed', { userId, tag, error: err instanceof Error ? err.message : String(err) })
    }
  }
}

async function notifyAudience(d: TeamQuestionDeps, q: TeamQuestion, groups: QuestionGroup[], authorName: string): Promise<void> {
  for (const userId of await audienceIds(d, q, groups)) {
    // Privacy mode: a hidden author reads "Hidden person" to this recipient.
    const locale = await d.localeOf?.(userId)
    const author = q.createdVia === 'system' ? companyBrainName(locale) : (await d.directory.privacy(userId)).maskPerson({ id: q.authorId, name: authorName }).name
    const n: QuestionNotification = { title: m.bell_question_asks({ name: author }, { locale }), body: q.text, url: questionHref(q.id), tag: questionTag(q) }
    try {
      await d.notify(userId, n)
    } catch (err) {
      console.error('[team-questions] notification failed', { userId, tag: n.tag, error: err instanceof Error ? err.message : String(err) })
    }
  }
}

// A question the company brain asked is no one's DM question (it only runs under the owner's id).
const between = (q: TeamQuestion, a: string, b: string) =>
  q.createdVia !== 'system' &&
  ((q.authorId === a && q.audienceUserIds.includes(b)) || (q.authorId === b && q.audienceUserIds.includes(a)))

export async function listQuestions(d: TeamQuestionDeps, userId: string, filter: QuestionFilter): Promise<{ questions: TeamQuestionView[] }> {
  await requireMember(d, userId)
  const groups = await d.groups.list()
  const viewer = await viewerOf(d, userId, groups)
  const tag = filter.tag ? normaliseTag(filter.tag) : null
  const status = filter.status ?? 'all'
  const rows = (await d.store.listVisible(viewer)).filter(
    (q) =>
      (!tag || q.tags.includes(tag)) &&
      (status === 'all' || q.status === status) &&
      (!filter.withPerson || between(q, userId, filter.withPerson)),
  )
  const all = await views(d, viewer, rows, groups)
  return { questions: filter.forMe ? all.filter((q) => q.forMe) : all }
}

export async function getQuestion(d: TeamQuestionDeps, userId: string, id: string): Promise<TeamQuestionView> {
  await requireMember(d, userId)
  const { q, viewer, groups } = await visible(d, userId, id)
  return one(d, viewer, q, groups)
}

export async function answerQuestion(d: TeamQuestionDeps, actor: QuestionActor, id: string, text: string): Promise<TeamQuestionView> {
  await requireMember(d, actor.userId)
  const body = text.trim()
  if (!body) throw new TeamQuestionError('invalid', 'Write the answer.')
  if (body.length > ANSWER_MAX) throw new TeamQuestionError('invalid', `Keep the answer under ${ANSWER_MAX} characters.`)
  const { q, viewer, groups } = await visible(d, actor.userId, id)
  if (q.status !== 'open') throw new TeamQuestionError('conflict', 'This question is closed: it takes no new answers.')
  if (actor.via === 'system') throw new TeamQuestionError('invalid', 'The company brain asks questions; it does not answer them.')
  const answerId = newIdOf(d)
  const updated = await d.store.addAnswer({ id: answerId, questionId: q.id, authorId: actor.userId, body, createdVia: actor.via, createdAt: nowOf(d), editedAt: null })
  if (!updated) throw new TeamQuestionError('conflict', 'This question was closed meanwhile: it takes no new answers.')
  // Answered: it is off the answerer's list, so its notification leaves their devices (the others still owe theirs).
  await withdrawFrom(d, q, [actor.userId])
  try {
    await d.brain.rememberAnswer({ questionId: q.id, answerId, answererId: actor.userId, via: actor.via, question: q.text, answer: body })
  } catch (err) {
    console.error('[team-questions] answer → brain failed', { questionId: q.id, answerId, error: err instanceof Error ? err.message : String(err) })
    throw new TeamQuestionError('brain_failed', 'Your answer is saved under the question, but the company brain could not take it in. Try again later or tell an admin.')
  }
  return one(d, viewer, updated, groups)
}

/**
 * Wish 16f6c533 (Ony): the author changes their own answer's text. Only the
 * author (or their assistant on their word); only while the question is open —
 * a closed question is settled, so its answers stay as they were when it closed.
 * Like answering, no one is notified (answerQuestion notifies no one either);
 * the edited answer goes into the company brain again, as the answer did.
 */
export async function editAnswer(d: TeamQuestionDeps, actor: QuestionActor, answerId: string, text: string): Promise<TeamQuestionView> {
  await requireMember(d, actor.userId)
  const body = text.trim()
  if (!body) throw new TeamQuestionError('invalid', 'Write the answer.')
  if (body.length > ANSWER_MAX) throw new TeamQuestionError('invalid', `Keep the answer under ${ANSWER_MAX} characters.`)
  const answer = await d.store.getAnswer(answerId)
  if (!answer) throw new TeamQuestionError('not_found', 'Answer not found.')
  const { q, viewer, groups } = await visible(d, actor.userId, answer.questionId)
  if (answer.authorId !== actor.userId) throw new TeamQuestionError('forbidden', 'Only the person who wrote an answer edits it.')
  if (q.status !== 'open') throw new TeamQuestionError('conflict', 'This question is closed: its answers can no longer be edited.')
  if (body === answer.body) return one(d, viewer, q, groups)
  const edited = await d.store.editAnswer(answerId, body, nowOf(d))
  if (!edited) throw new TeamQuestionError('conflict', 'This question was closed meanwhile: its answers can no longer be edited.')
  try {
    await d.brain.rememberAnswer({ questionId: q.id, answerId, answererId: actor.userId, via: actor.via, question: q.text, answer: body })
  } catch (err) {
    console.error('[team-questions] edited answer → brain failed', { questionId: q.id, answerId, error: err instanceof Error ? err.message : String(err) })
    throw new TeamQuestionError('brain_failed', 'Your edit is saved under the question, but the company brain could not take it in. Try again later or tell an admin.')
  }
  const fresh = await d.store.get(q.id)
  return one(d, viewer, fresh ?? q, groups)
}

export async function closeQuestion(d: TeamQuestionDeps, actor: QuestionActor, id: string): Promise<TeamQuestionView> {
  await requireMember(d, actor.userId)
  const { q, viewer, groups } = await visible(d, actor.userId, id)
  if (q.authorId !== actor.userId) throw new TeamQuestionError('forbidden', 'Only the person who asked closes a question.')
  if (q.status !== 'open') throw new TeamQuestionError('conflict', 'This question is already closed.')
  const closed = await d.store.close(q.id, nowOf(d))
  if (!closed) throw new TeamQuestionError('conflict', 'This question is already closed.')
  await withdrawFrom(d, q, await audienceIds(d, q, groups))
  return one(d, viewer, closed, groups)
}

/**
 * Wish 8581d484 (Ony): the company brain no longer asks questions to members. Closes every question it
 * asked that is still open (their answers stay) and withdraws its notifications from the people asked,
 * as closeQuestion does. No person acts, so no person's tool call carries it: it runs once from the
 * wiki tick (brain/wiki/tick.ts). Returns how many it closed.
 */
export async function closeBrainQuestions(d: TeamQuestionDeps): Promise<number> {
  const groups = await d.groups.list()
  let closed = 0
  for (const q of await d.store.listOpenFromBrain()) {
    if (!(await d.store.close(q.id, nowOf(d)))) continue
    closed++
    await withdrawFrom(d, q, await audienceIds(d, q, groups))
  }
  return closed
}

/**
 * Wish 58fe92b1 (Ony): "some questions are really unnecessary". Who may delete a question:
 * the person who asked it, an owner or admin, and — for one the company brain asked — anyone it
 * is addressed to (by name or through a group; a question to the whole company: every member).
 * Structural only: the audience is the question's own lists, read now like everywhere else.
 */
export function mayDelete(q: TeamQuestion, userId: string, admin: boolean, groups: QuestionGroup[]): boolean {
  if (admin) return true
  if (q.createdVia !== 'system') return q.authorId === userId
  if (q.audienceKind === 'company') return true
  if (q.audienceUserIds.includes(userId)) return true
  return groups.some((g) => q.audienceGroupIds.includes(g.id) && g.memberIds.includes(userId))
}

/**
 * Deletes a question for good: its answers and the answer thoughts in the answerers' brains go
 * with it (ON DELETE CASCADE, drizzle/0183 + 0203); its notification is withdrawn from the audience's
 * devices. Nothing else points at it: pushes are not stored, the inbox and Needs you read open questions live, a stale done mark matches nothing.
 */
export async function deleteQuestion(d: TeamQuestionDeps, actor: QuestionActor, id: string): Promise<{ deleted: true; id: string; text: string }> {
  await requireMember(d, actor.userId)
  const { q, groups } = await visible(d, actor.userId, id)
  if (!mayDelete(q, actor.userId, await d.isAdmin(actor.userId), groups))
    throw new TeamQuestionError('forbidden', 'Only the person who asked, an owner or an admin deletes this question.')
  const audience = await audienceIds(d, q, groups)
  if (!(await d.store.delete(q.id))) throw new TeamQuestionError('not_found', 'Question not found.')
  await withdrawFrom(d, q, audience)
  return { deleted: true, id: q.id, text: q.text }
}

/** The tags in use on the questions the person can read, most used first (the page's autocomplete). */
export async function listQuestionTags(d: TeamQuestionDeps, userId: string): Promise<{ tags: Array<{ tag: string; count: number }> }> {
  await requireMember(d, userId)
  const viewer = await viewerOf(d, userId)
  const counts = new Map<string, number>()
  for (const q of await d.store.listVisible(viewer)) for (const t of q.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return {
    tags: [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
  }
}

/** Who a question can be put to: the company's groups and members (the page's audience picker; privacy mode leaves hidden people out). */
export async function listAudience(d: TeamQuestionDeps, userId: string): Promise<{ groups: Array<{ id: string; name: string }>; people: QuestionPerson[] }> {
  await requireMember(d, userId)
  const [groups, people, privacy] = await Promise.all([d.groups.list(), d.directory.list(), d.directory.privacy(userId)])
  return { groups: groups.map((g) => ({ id: g.id, name: g.name })), people: privacy.visiblePeople(people).map((p) => ({ id: p.id, name: p.name })) }
}
