import { describe, expect, it } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { INPUT_ROUTES, memoryInputRoute, ROUTE_ASK_BELOW, routeInput, type RouteDeps, type RouteClef } from './input-route'

function setup(clef: RouteClef | Error) {
  const filed: Array<{ route: string; userId: string; text: string; via: string }> = []
  const unfiled: Array<{ route: string; id: string }> = []
  const labels: Array<{ decisionId: string; choice: string; userId: string }> = []
  const decided: string[] = []
  const deps: RouteDeps = {
    async decide(input) {
      decided.push(input.text)
      if (clef instanceof Error) throw clef
      return clef
    },
    async label(decisionId, choice, userId) {
      labels.push({ decisionId, choice, userId })
    },
    async file(route, userId, text, via) {
      filed.push({ route, userId, text, via })
      return { id: `${route}-1`, url: `/m/memory/${route}` }
    },
    async unfile(route, _userId, id) {
      unfiled.push({ route, id })
    },
  }
  return { deps, filed, unfiled, labels, decided }
}

const sure = (choice: (typeof INPUT_ROUTES)[number], confidence = 0.9): RouteClef => ({
  decisionId: 'd-1',
  choice,
  confidence,
  distribution: { [choice]: confidence, question: 1 - confidence },
})
const me = { kind: 'self' as const, userId: 'ony' }

describe('memory.input_route (the one door, M1)', () => {
  it('is a closed set Clef decides, enforced, logging only the length of the private text', () => {
    expect(memoryInputRoute.choices).toEqual(['question', 'remember', 'task', 'document', 'reminder'])
    expect(memoryInputRoute.status).toBe('enforced')
    expect(memoryInputRoute.logInput({ userId: 'ony', text: 'Call Acme on Friday' })).toEqual({ textChars: 19 })
    expect(memoryInputRoute.state({ userId: 'ony', text: 'Call Acme on Friday' })).toContain('Call Acme on Friday')
  })

  it('only an explicit thing to do is a task; information, strategy and notes are remembered (wish bb238b3f)', () => {
    expect(memoryInputRoute.criteria.task).toMatch(/explicitly/)
    expect(memoryInputRoute.criteria.task).toMatch(/never a task unless the person says it is to be done/)
    expect(memoryInputRoute.criteria.remember).toMatch(/strategy/)
    expect(memoryInputRoute.criteria.remember).toMatch(/When in doubt between remember and task, it is remember/)
  })

  it('remember is captured without a category: the brain never files it as a task (wish bb238b3f)', async () => {
    const { deps, filed } = setup(sure('remember'))
    const out = await routeInput(deps, me, { text: 'New angle for sales: lead with the security story' })
    expect(out).toMatchObject({ outcome: 'filed', route: 'remember' })
    expect(filed).toEqual([{ route: 'remember', userId: 'ony', text: 'New angle for sales: lead with the security story', via: 'self' }])
  })

  it('files a thing to remember, a task and a document with no chat turn', async () => {
    for (const route of ['remember', 'task', 'document'] as const) {
      const { deps, filed } = setup(sure(route))
      const r = await routeInput(deps, me, { text: '  Acme pays net 30.  ' })
      expect(r).toEqual({ outcome: 'filed', route, id: `${route}-1`, url: `/m/memory/${route}`, decisionId: 'd-1', confidence: 0.9, source: 'jev' })
      expect(filed).toEqual([{ route, userId: 'ony', text: 'Acme pays net 30.', via: 'self' }])
    }
  })

  it('a question opens the chat; a reminder goes to the chat too (the assistant writes its time), nothing is filed', async () => {
    for (const route of ['question', 'reminder'] as const) {
      const { deps, filed } = setup(sure(route))
      expect(await routeInput(deps, me, { text: 'What did Acme say?' })).toEqual({ outcome: 'chat', route, decisionId: 'd-1', confidence: 0.9, source: 'jev' })
      expect(filed).toEqual([])
    }
  })

  it('a conversation is the default and opens the chat even when Clef is not sure (owner 2026-12-30)', async () => {
    // The live case: 0.45 question, 0.39 task — the bar asked "What is this?" and no chat opened.
    const { deps, filed } = setup({ decisionId: 'd-3', choice: 'question', confidence: 0.4543, distribution: { question: 0.4543, task: 0.3917, remember: 0.1071 } })
    expect(await routeInput(deps, me, { text: 'I am not happy with our pricing page' })).toEqual({
      outcome: 'chat',
      route: 'question',
      decisionId: 'd-3',
      confidence: 0.4543,
      source: 'jev',
    })
    expect(filed).toEqual([])
    expect(memoryInputRoute.instructions).toMatch(/first of all a place to talk with the brain/)
    expect(memoryInputRoute.criteria.question).toMatch(/When it is not clearly one of the others, it is this/)
    // "Save this as a skill: <link>" made the bar ask "What is this?": the chat saves it.
    expect(memoryInputRoute.criteria.question).toMatch(/save, change or use a skill/)
  })

  it('an unsure reminder is asked about, not set', async () => {
    const { deps } = setup({ decisionId: 'd-4', choice: 'reminder', confidence: 0.4, distribution: { reminder: 0.4, task: 0.33, remember: 0.27 } })
    expect(await routeInput(deps, me, { text: 'Acme on Friday' })).toMatchObject({ outcome: 'unsure', decisionId: 'd-4' })
  })

  it('below the threshold it asks the person instead of guessing: nothing filed, the choices most likely first', async () => {
    const { deps, filed } = setup({ decisionId: 'd-2', choice: 'task', confidence: ROUTE_ASK_BELOW - 0.01, distribution: { task: 0.59, remember: 0.3, question: 0.11 } })
    const r = await routeInput(deps, me, { text: 'Acme renewal' })
    expect(r).toEqual({ outcome: 'unsure', decisionId: 'd-2', choices: ['task', 'remember', 'question', 'document', 'reminder'] })
    expect(filed).toEqual([])
  })

  it('the person’s choice skips Clef and is logged as the label of the decision it corrects', async () => {
    const { deps, filed, labels, decided } = setup(sure('task'))
    const r = await routeInput(deps, me, { text: 'Acme renewal', as: 'remember', decision_id: 'd-2' })
    expect(decided).toEqual([])
    expect(r).toMatchObject({ outcome: 'filed', route: 'remember', decisionId: 'd-2', confidence: null, source: 'person' })
    expect(labels).toEqual([{ decisionId: 'd-2', choice: 'remember', userId: 'ony' }])
    expect(filed).toHaveLength(1)
  })

  it('change: files it anew first, then removes what it filed before', async () => {
    const { deps, filed, unfiled } = setup(sure('task'))
    const r = await routeInput(deps, me, { text: 'Acme renewal', as: 'document', decision_id: 'd-1', replaces: { route: 'task', id: 'task-9' } })
    expect(r).toMatchObject({ outcome: 'filed', route: 'document' })
    expect(filed.map((f) => f.route)).toEqual(['document'])
    expect(unfiled).toEqual([{ route: 'task', id: 'task-9' }])
  })

  it('a Clef failure fails loud — nothing is filed, no fallback to the chat model', async () => {
    const { deps, filed } = setup(new Error('clef down'))
    await expect(routeInput(deps, me, { text: 'x' })).rejects.toThrow('clef down')
    expect(filed).toEqual([])
  })

  it('refuses an empty input and a replace without the person’s choice', async () => {
    const { deps } = setup(sure('task'))
    await expect(routeInput(deps, me, { text: '   ' })).rejects.toBeInstanceOf(KernelError)
    await expect(routeInput(deps, me, { text: 'x', replaces: { route: 'task', id: 't' } })).rejects.toBeInstanceOf(KernelError)
  })
})
