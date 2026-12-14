import { describe, expect, it } from 'vitest'
import { memoryTeamQuestionStore } from './memory-store'
import { editAnswer,
  answerQuestion,
  askQuestion,
  closeBrainQuestions,
  closeQuestion,
  deleteQuestion,
  getQuestion,
  listAudience,
  listQuestions,
  listQuestionTags,
  normaliseTags,
  TeamQuestionError,
  type AnswerKnowledge,
  type TeamQuestionDeps,
} from './service'
import { privacyOff } from '$lib/server/privacy/rule'

const MEMBERS = [
  { id: 'ony', name: 'Ony' },
  { id: 'alex', name: 'Alex' },
  { id: 'kim', name: 'Kim' },
  { id: 'sam', name: 'Sam' },
]

const ADMINS = new Set(['sam'])

function setup() {
  let t = Date.parse('2026-11-25T09:00:00Z')
  let n = 0
  const groups = [
    { id: 'g-sales', name: 'Sales', memberIds: ['alex'] },
    { id: 'g-dev', name: 'Dev', memberIds: ['kim'] },
  ]
  const remembered: AnswerKnowledge[] = []
  const deps: TeamQuestionDeps = {
    store: memoryTeamQuestionStore(),
    notify: async () => {},
    withdraw: async () => {},
    isAdmin: async (id) => ADMINS.has(id),
    brain: {
      async rememberAnswer(a) {
        remembered.push(a)
        return { thoughtId: `t-${remembered.length}` }
      },
    },
    directory: {
      async get(id) {
        return MEMBERS.find((m) => m.id === id) ?? null
      },
      async list() {
        return MEMBERS
      },
      async formerName() {
        return null
      },
      privacy: privacyOff,
    },
    groups: { list: async () => groups },
    now: () => new Date((t += 60_000)),
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  }
  return { deps, groups, remembered }
}

const person = (userId: string) => ({ userId, via: 'person' as const })

describe('team questions: a push to the people asked', () => {
  it('a company question notifies every member but the asker, with the questions page as the link', async () => {
    const { deps } = setup()
    const sent: Array<{ userId: string; title: string; body: string; url: string; tag: string }> = []
    deps.notify = async (userId, n) => {
      sent.push({ userId, ...n })
    }
    const q = await askQuestion(deps, person('ony'), { text: 'Who has the van key?', tags: [], audience: { kind: 'company' } })
    expect(sent.map((s) => s.userId).sort()).toEqual(['alex', 'kim', 'sam'])
    expect(sent[0]).toMatchObject({ title: 'Ony asks', body: 'Who has the van key?', url: `/m/memory/questions?for=me#question-${q.id}`, tag: `question-${q.id}` })
  })

  it('a chosen question notifies the chosen groups and people once each, never the asker', async () => {
    const { deps } = setup()
    const sent: string[] = []
    deps.notify = async (userId) => {
      sent.push(userId)
    }
    await askQuestion(deps, person('alex'), {
      text: 'Demo on Friday?',
      tags: [],
      audience: { kind: 'chosen', groupIds: ['g-sales', 'g-dev'], userIds: ['kim', 'alex', 'sam'] },
    })
    expect(sent.sort()).toEqual(['kim', 'sam'])
  })

  it('a failed push does not fail the question', async () => {
    const { deps } = setup()
    deps.notify = async () => {
      throw new Error('push service down')
    }
    const q = await askQuestion(deps, person('ony'), { text: 'Still asked?', tags: [], audience: { kind: 'company' } })
    expect(q.status).toBe('open')
  })
})

describe('team questions: the notification is withdrawn once it is settled', () => {
  it('answering withdraws it from the answerer only (the others still owe their answer)', async () => {
    const { deps } = setup()
    const gone: string[] = []
    deps.withdraw = async (userId, tag) => void gone.push(`${userId} ${tag}`)
    const q = await askQuestion(deps, person('ony'), { text: 'Van key?', tags: [], audience: { kind: 'company' } })
    await answerQuestion(deps, person('alex'), q.id, 'In the drawer')
    expect(gone).toEqual([`alex question-${q.id}`])
  })

  it('closing and deleting withdraw it from everyone it was asked of', async () => {
    const { deps } = setup()
    const gone: string[] = []
    deps.withdraw = async (userId) => void gone.push(userId)
    const a = await askQuestion(deps, person('ony'), { text: 'Demo?', tags: [], audience: { kind: 'chosen', groupIds: ['g-dev'], userIds: ['sam'] } })
    await closeQuestion(deps, person('ony'), a.id)
    expect(gone.sort()).toEqual(['kim', 'sam'])
    gone.length = 0
    const b = await askQuestion(deps, person('ony'), { text: 'Lunch?', tags: [], audience: { kind: 'company' } })
    await deleteQuestion(deps, person('ony'), b.id)
    expect(gone.sort()).toEqual(['alex', 'kim', 'sam'])
  })

  it('a failed withdrawal does not fail the answer', async () => {
    const { deps } = setup()
    deps.withdraw = async () => {
      throw new Error('push service down')
    }
    const q = await askQuestion(deps, person('ony'), { text: 'Still?', tags: [], audience: { kind: 'company' } })
    await expect(answerQuestion(deps, person('kim'), q.id, 'Yes')).resolves.toMatchObject({ id: q.id })
  })
})

describe('team questions', () => {
  it('asks the whole company: every member reads it, it is open for them until they answer', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), {
      text: '  Wie buchen wir Reisekosten ab?  ',
      tags: ['Finanzen', '#reisen', 'finanzen'],
      audience: { kind: 'company' },
    })
    expect(q).toMatchObject({
      text: 'Wie buchen wir Reisekosten ab?',
      tags: ['finanzen', 'reisen'],
      audience: { kind: 'company', groups: [], people: [] },
      status: 'open',
      author: { id: 'ony', name: 'Ony' },
      mine: true,
      forMe: false,
      answers: [],
    })
    for (const id of ['alex', 'kim', 'sam']) {
      const [seen] = (await listQuestions(deps, id, { forMe: true })).questions
      expect(seen).toMatchObject({ id: q.id, mine: false, forMe: true })
    }
    const answered = await answerQuestion(deps, person('alex'), q.id, 'Über das Spesenformular in Drive.')
    expect(answered.answers).toMatchObject([{ author: { id: 'alex', name: 'Alex' }, text: 'Über das Spesenformular in Drive.' }])
    expect(answered).toMatchObject({ answeredByMe: true, forMe: false })
    expect((await listQuestions(deps, 'alex', { forMe: true })).questions).toEqual([])
    expect((await listQuestions(deps, 'kim', { forMe: true })).questions).toHaveLength(1)
  })

  it('a question for chosen groups and people is visible to them and the asker only', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), {
      text: 'Who owns the Acme renewal?',
      tags: ['sales'],
      audience: { kind: 'chosen', groupIds: ['g-sales'], userIds: ['sam'] },
    })
    expect(q.audience).toEqual({ kind: 'chosen', groups: [{ id: 'g-sales', name: 'Sales' }], people: [{ id: 'sam', name: 'Sam' }] })
    expect((await listQuestions(deps, 'alex', {})).questions.map((x) => x.id)).toEqual([q.id])
    expect((await listQuestions(deps, 'sam', {})).questions.map((x) => x.id)).toEqual([q.id])
    expect((await listQuestions(deps, 'ony', {})).questions.map((x) => x.id)).toEqual([q.id])
    expect((await listQuestions(deps, 'kim', {})).questions).toEqual([])
    await expect(getQuestion(deps, 'kim', q.id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(answerQuestion(deps, person('kim'), q.id, 'Me?')).rejects.toMatchObject({ code: 'not_found' })
    expect((await listQuestionTags(deps, 'kim')).tags).toEqual([])
  })

  it('group membership is read when the question is read: someone added to the group later sees it', async () => {
    const { deps, groups } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Release on Friday?', tags: [], audience: { kind: 'chosen', groupIds: ['g-dev'], userIds: [] } })
    await expect(getQuestion(deps, 'sam', q.id)).rejects.toMatchObject({ code: 'not_found' })
    groups[1]!.memberIds.push('sam')
    expect((await getQuestion(deps, 'sam', q.id)).id).toBe(q.id)
  })

  it('refuses an empty or long question, unknown groups and people, an empty chosen audience, too many tags', async () => {
    const { deps } = setup()
    const ask = (input: Parameters<typeof askQuestion>[2]) => askQuestion(deps, person('ony'), input)
    await expect(ask({ text: '   ', tags: [], audience: { kind: 'company' } })).rejects.toMatchObject({ code: 'invalid' })
    await expect(ask({ text: 'x'.repeat(501), tags: [], audience: { kind: 'company' } })).rejects.toMatchObject({ code: 'invalid' })
    await expect(ask({ text: 'Q?', tags: [], audience: { kind: 'chosen', groupIds: [], userIds: [] } })).rejects.toMatchObject({ code: 'invalid' })
    await expect(ask({ text: 'Q?', tags: [], audience: { kind: 'chosen', groupIds: ['nope'], userIds: [] } })).rejects.toThrow(/No such group/)
    await expect(ask({ text: 'Q?', tags: [], audience: { kind: 'chosen', groupIds: [], userIds: ['contact-1'] } })).rejects.toThrow(/not a member/)
    await expect(ask({ text: 'Q?', tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], audience: { kind: 'company' } })).rejects.toThrow(/at most 8/)
    await expect(askQuestion(deps, person('stranger'), { text: 'Q?', tags: [], audience: { kind: 'company' } })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('someone who is no member of the company reads nothing, not even company-wide questions', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Q?', tags: ['hr'], audience: { kind: 'company' } })
    await expect(listQuestions(deps, 'stranger', {})).rejects.toMatchObject({ code: 'forbidden' })
    await expect(getQuestion(deps, 'stranger', q.id)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(listQuestionTags(deps, 'stranger')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(listAudience(deps, 'stranger')).rejects.toMatchObject({ code: 'forbidden' })
    expect(await listAudience(deps, 'ony')).toEqual({
      groups: [
        { id: 'g-sales', name: 'Sales' },
        { id: 'g-dev', name: 'Dev' },
      ],
      people: MEMBERS,
    })
  })

  it('normalises tags structurally: trim, collapse spaces, drop a leading #, lower case, dedupe', () => {
    expect(normaliseTags(['  Kunden  Service ', '#HR', 'hr', ''])).toEqual(['kunden service', 'hr'])
    expect(() => normaliseTags(['x'.repeat(41)])).toThrow(TeamQuestionError)
  })

  it('filters by tag and status; tags list counts the visible questions', async () => {
    const { deps } = setup()
    const a = await askQuestion(deps, person('ony'), { text: 'A?', tags: ['hr'], audience: { kind: 'company' } })
    const b = await askQuestion(deps, person('ony'), { text: 'B?', tags: ['hr', 'it'], audience: { kind: 'company' } })
    await closeQuestion(deps, person('ony'), a.id)
    expect((await listQuestions(deps, 'alex', { tag: 'HR' })).questions.map((q) => q.id)).toEqual([b.id, a.id])
    expect((await listQuestions(deps, 'alex', { tag: 'hr', status: 'open' })).questions.map((q) => q.id)).toEqual([b.id])
    expect((await listQuestions(deps, 'alex', { status: 'closed' })).questions.map((q) => q.id)).toEqual([a.id])
    expect((await listQuestions(deps, 'alex', { forMe: true })).questions.map((q) => q.id)).toEqual([b.id])
    expect((await listQuestionTags(deps, 'alex')).tags).toEqual([
      { tag: 'hr', count: 2 },
      { tag: 'it', count: 1 },
    ])
  })

  it('an answer becomes brain knowledge: the question and the answer, linked to the question, in the answerer’s brain', async () => {
    const { deps, remembered } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Wie buchen wir Reisekosten ab?', tags: [], audience: { kind: 'company' } })
    const answered = await answerQuestion(deps, { userId: 'alex', via: 'assistant' }, q.id, '  Über das Spesenformular in Drive.  ')
    expect(remembered).toEqual([
      {
        questionId: q.id,
        answerId: answered.answers[0]!.id,
        answererId: 'alex',
        via: 'assistant',
        question: 'Wie buchen wir Reisekosten ab?',
        answer: 'Über das Spesenformular in Drive.',
      },
    ])
  })

  it('fails loud when the brain cannot take the answer in (the answer itself stays saved)', async () => {
    const { deps } = setup()
    deps.brain = {
      rememberAnswer: async () => {
        throw new Error('embedding down')
      },
    }
    const q = await askQuestion(deps, person('ony'), { text: 'Q?', tags: [], audience: { kind: 'company' } })
    await expect(answerQuestion(deps, person('alex'), q.id, 'A.')).rejects.toMatchObject({ code: 'brain_failed' })
    expect((await getQuestion(deps, 'ony', q.id)).answers).toHaveLength(1)
  })

  it('the author edits their own answer while open (edited_at kept, brain told again); others and closed questions are refused', async () => {
    const { deps, remembered } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Q?', tags: [], audience: { kind: 'company' } })
    const answered = await answerQuestion(deps, person('alex'), q.id, 'Old.')
    const answerId = answered.answers[0]!.id
    expect(answered.answers[0]).toMatchObject({ editedAt: null, mine: true })
    const edited = await editAnswer(deps, person('alex'), answerId, '  New.  ')
    expect(edited.answers[0]).toMatchObject({ id: answerId, text: 'New.', mine: true })
    expect(edited.answers[0]!.editedAt).not.toBeNull()
    expect(remembered.at(-1)).toMatchObject({ answerId, answer: 'New.' })
    expect((await getQuestion(deps, 'ony', q.id)).answers[0]).toMatchObject({ text: 'New.', mine: false })
    await expect(editAnswer(deps, person('ony'), answerId, 'Hijack')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(editAnswer(deps, person('alex'), answerId, '   ')).rejects.toMatchObject({ code: 'invalid' })
    await expect(editAnswer(deps, person('alex'), 'missing', 'x')).rejects.toMatchObject({ code: 'not_found' })
    await closeQuestion(deps, person('ony'), q.id)
    await expect(editAnswer(deps, person('alex'), answerId, 'Late')).rejects.toMatchObject({ code: 'conflict' })
  })

  it('only the asker closes; a closed question takes no answers', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Q?', tags: [], audience: { kind: 'company' } })
    await expect(closeQuestion(deps, person('alex'), q.id)).rejects.toMatchObject({ code: 'forbidden' })
    const closed = await closeQuestion(deps, person('ony'), q.id)
    expect(closed).toMatchObject({ status: 'closed', forMe: false })
    expect(closed.closedAt).not.toBeNull()
    await expect(closeQuestion(deps, person('ony'), q.id)).rejects.toMatchObject({ code: 'conflict' })
    await expect(answerQuestion(deps, person('alex'), q.id, 'Late')).rejects.toMatchObject({ code: 'conflict' })
    await expect(answerQuestion(deps, person('alex'), 'missing', 'x')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('refuses an empty or overlong answer; records the assistant when it answers on the person’s word', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, { userId: 'ony', via: 'assistant' }, { text: 'Q?', tags: [], audience: { kind: 'company' } })
    expect(q.createdVia).toBe('assistant')
    await expect(answerQuestion(deps, person('alex'), q.id, '  ')).rejects.toMatchObject({ code: 'invalid' })
    await expect(answerQuestion(deps, person('alex'), q.id, 'x'.repeat(4001))).rejects.toMatchObject({ code: 'invalid' })
    const a = await answerQuestion(deps, { userId: 'alex', via: 'assistant' }, q.id, 'Yes.')
    expect(a.answers[0]).toMatchObject({ createdVia: 'assistant' })
  })

  it('names a former member when the asker or an answerer left', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Q?', tags: [], audience: { kind: 'company' } })
    deps.directory.get = async (id) => MEMBERS.find((m) => m.id === id && id !== 'ony') ?? null
    expect((await getQuestion(deps, 'alex', q.id)).author).toEqual({ id: 'ony', name: 'A former member' })
  })
})

/**
 * A question the company brain asked before wish 8581d484 (stored as the nightly lint did: under the
 * owner's id, createdVia 'system'). askQuestion refuses the brain now, so old rows are seeded directly.
 */
let brainQuestions = 0
async function brainAsked(deps: TeamQuestionDeps, text: string, audience: { groupIds?: string[]; userIds?: string[] }) {
  const at = new Date('2026-11-20T09:00:00Z')
  const id = `00000000-0000-4000-9000-${String(++brainQuestions).padStart(12, '0')}`
  await deps.store.insert({
    id, authorId: 'ony', text, tags: ['company-knowledge'], audienceKind: 'chosen', audienceGroupIds: audience.groupIds ?? [], audienceUserIds: audience.userIds ?? [],
    status: 'open', createdVia: 'system', createdAt: at, updatedAt: at, closedAt: null,
  })
  return getQuestion(deps, 'ony', id)
}

describe('only people ask questions to members (wish 8581d484)', () => {
  it('the company brain cannot ask one: refused, nothing stored, no one notified', async () => {
    const { deps } = setup()
    const sent: string[] = []
    deps.notify = async (u) => void sent.push(u)
    await expect(
      askQuestion(deps, { userId: 'ony', via: 'system' }, { text: 'Who owns X?', tags: [], audience: { kind: 'chosen', groupIds: [], userIds: ['alex'] } }),
    ).rejects.toMatchObject({ code: 'forbidden' })
    expect(deps.store.questions.size).toBe(0)
    expect(sent).toEqual([])
  })

  it('closeBrainQuestions closes every open brain question (answers kept), withdraws its push from everyone asked — the owner too — and leaves people’s questions open', async () => {
    const { deps } = setup()
    const withdrawn: string[] = []
    deps.withdraw = async (u, tag) => void withdrawn.push(`${u} ${tag}`)
    const named = await brainAsked(deps, 'Who owns X?', { userIds: ['alex', 'ony'] })
    const viaGroup = await brainAsked(deps, 'Who owns Y?', { groupIds: ['g-dev'] })
    await answerQuestion(deps, person('alex'), named.id, 'Me.')
    withdrawn.length = 0
    const human = await askQuestion(deps, person('ony'), { text: 'Van key?', tags: [], audience: { kind: 'company' } })
    expect(await closeBrainQuestions(deps)).toBe(2)
    expect((await getQuestion(deps, 'alex', named.id)).status).toBe('closed')
    expect((await getQuestion(deps, 'alex', named.id)).answers.map((a) => a.text)).toEqual(['Me.'])
    expect((await getQuestion(deps, 'kim', viaGroup.id)).status).toBe('closed')
    expect((await getQuestion(deps, 'alex', human.id)).status).toBe('open')
    expect(withdrawn.sort()).toEqual([`alex question-${named.id}`, `kim question-${viaGroup.id}`, `ony question-${named.id}`])
    expect(await closeBrainQuestions(deps)).toBe(0)
  })
})

describe('deleteQuestion (wish 58fe92b1)', () => {

  it('the asker deletes their question; answers go with it', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Van key?', tags: [], audience: { kind: 'company' } })
    await answerQuestion(deps, person('alex'), q.id, 'Desk drawer')
    expect(await deleteQuestion(deps, person('ony'), q.id)).toEqual({ deleted: true, id: q.id, text: 'Van key?' })
    await expect(getQuestion(deps, 'ony', q.id)).rejects.toMatchObject({ code: 'not_found' })
    expect(await deps.store.answers([q.id])).toEqual([])
  })

  it('a person asked by a colleague may not delete it', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Van key?', tags: [], audience: { kind: 'chosen', groupIds: [], userIds: ['alex'] } })
    await expect(deleteQuestion(deps, person('alex'), q.id)).rejects.toMatchObject({ code: 'forbidden' })
    expect((await getQuestion(deps, 'alex', q.id)).canDelete).toBe(false)
  })

  it('an owner or admin deletes any question they can read', async () => {
    const { deps } = setup()
    const q = await askQuestion(deps, person('ony'), { text: 'Van key?', tags: [], audience: { kind: 'company' } })
    expect((await getQuestion(deps, 'sam', q.id)).canDelete).toBe(true)
    await expect(deleteQuestion(deps, person('sam'), q.id)).resolves.toMatchObject({ deleted: true })
  })

  it('a question the company brain asked: shown as the brain, deletable by the person addressed (by name or group), not by others', async () => {
    const { deps } = setup()
    const named = await brainAsked(deps, 'Who owns X?', { userIds: ['alex'] })
    expect(named.author).toEqual({ id: 'company-brain', name: 'The company brain' })
    expect(named.askedByBrain).toBe(true)
    expect(named.mine).toBe(false)
    expect((await getQuestion(deps, 'alex', named.id)).canDelete).toBe(true)
    const viaGroup = await brainAsked(deps, 'Who owns Y?', { groupIds: ['g-dev'] })
    await expect(deleteQuestion(deps, person('alex'), viaGroup.id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(deleteQuestion(deps, person('kim'), viaGroup.id)).resolves.toMatchObject({ deleted: true })
    await expect(deleteQuestion(deps, person('alex'), named.id)).resolves.toMatchObject({ deleted: true })
  })

  it('a colleague asking one member notifies that member, linked to the question', async () => {
    const { deps } = setup()
    const sent: Array<{ userId: string; url: string }> = []
    deps.notify = async (userId, n) => void sent.push({ userId, url: n.url })
    const q = await askQuestion(deps, person('ony'), { text: 'Van key?', tags: [], audience: { kind: 'chosen', groupIds: [], userIds: ['alex'] } })
    expect(sent).toEqual([{ userId: 'alex', url: `/m/memory/questions?for=me#question-${q.id}` }])
  })

  it('deleting a question already gone is not found', async () => {
    const { deps } = setup()
    await expect(deleteQuestion(deps, person('ony'), '00000000-0000-4000-8000-999999999999')).rejects.toMatchObject({ code: 'not_found' })
  })
})
