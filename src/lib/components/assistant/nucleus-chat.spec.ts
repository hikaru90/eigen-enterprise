import { describe, expect, it } from 'vitest'
import {
  approvalRequiredTurn,
  assistantTurnFromResponse,
  failedTurn,
  nucleusTurnForProgressEvent,
  nucleusTurnsFromPersisted,
  compactionTurn,
  approvalActionLabel,
  persistedApprovalIds,
  replyCostPartLabel,
  withApprovalStatus,
  withRunningStepsStopped,
  withToolStepFinished,
  statusLabelForProgressEvent,
  toolPreviewTurn,
  userTurn,
} from './nucleus-chat'

describe('nucleus-chat entries', () => {
  it('builds user turns', () => {
    expect(userTurn('i need a website')).toEqual({
      role: 'user',
      content: 'i need a website',
    })
  })

  it('builds assistant turns from the sanitized stream response', () => {
    expect(assistantTurnFromResponse('Okay — what does your brand sound like?')).toEqual({
      role: 'assistant',
      content: 'Okay — what does your brand sound like?',
    })
  })

  it('returns null for an empty assistant response instead of a blank bubble', () => {
    expect(assistantTurnFromResponse('   ')).toBeNull()
  })

  it('marks failed turns so the surface can render them loud', () => {
    expect(failedTurn('Request cancelled.')).toEqual({
      role: 'assistant',
      content: 'Request cancelled.',
      failed: true,
    })
  })

  it('attaches a provider-setup action when the failure is missing configuration', () => {
    expect(
      failedTurn('Error: Platform EUrouter not configured: set LLM_BASE_URL', {
        providerSetup: true,
      }),
    ).toEqual({
      role: 'assistant',
      content: 'Error: Platform EUrouter not configured: set LLM_BASE_URL',
      failed: true,
      providerSetup: true,
    })
  })
})

describe('nucleus-chat status line', () => {
  it('keeps reasoning off the status line (it is a step of its own)', () => {
    expect(statusLabelForProgressEvent({ type: 'thinking', content: 'internal' })).toBeNull()
  })

  it('maps progress labels and tool activity to one quiet status', () => {
    expect(
      statusLabelForProgressEvent({ type: 'agent_progress', label: 'Planning next step' }),
    ).toBe('Planning next step')
    expect(
      statusLabelForProgressEvent({
        type: 'tool_call',
        tool: 'create_text_file',
        arguments: {},
      }),
    ).toBe('Creating text note')
    expect(statusLabelForProgressEvent({ type: 'tool_executing', tool: 'answer_question' })).toBe(
      'Answering your question',
    )
    expect(
      statusLabelForProgressEvent({
        type: 'tool_progress',
        tool: 'answer_question',
        phase: 'run',
        label: 'Answering your question',
      }),
    ).toBe('Answering your question')
    expect(
      statusLabelForProgressEvent({
        type: 'tool_result',
        tool: 'answer_question',
        preview: 'x',
      }),
    ).toBe('Preparing your reply…')
  })

  it('stays quiet for harness-path events that render inline or as cards', () => {
    expect(
      statusLabelForProgressEvent({
        type: 'tool.preview',
        tool: 'email.send_mail',
        inputSummary: '{"to":"a@b.c"}',
      }),
    ).toBeNull()
    expect(
      statusLabelForProgressEvent({
        type: 'approval.required',
        tool: 'email.send_mail',
        approvalId: 'a',
      }),
    ).toBeNull()
    expect(statusLabelForProgressEvent({ type: 'message_delta', content: 'Hel' })).toBeNull()
    // The stored message id (edit-and-resend) is bookkeeping, never a status or a turn.
    const accepted = { type: 'turn.accepted', sessionId: 's', messageId: 'm' } as const
    expect(statusLabelForProgressEvent(accepted)).toBeNull()
    expect(nucleusTurnForProgressEvent(accepted)).toBeNull()
  })
})

describe('nucleus-chat harness turns', () => {
  it('builds a tool preview turn with the bounded input summary', () => {
    expect(toolPreviewTurn('email.send_mail', 'to: a@b.c', { stepId: 's1', status: 'running' })).toEqual({
      role: 'tool_preview',
      tool: 'email.send_mail',
      inputSummary: 'to: a@b.c',
      stepId: 's1',
      status: 'running',
      resultSummary: null,
    })
    expect(toolPreviewTurn('memory.echo', null)).toEqual({
      role: 'tool_preview',
      tool: 'memory.echo',
      inputSummary: null,
      stepId: null,
      status: null,
      resultSummary: null,
    })
  })

  it('a finished step takes its state and result; steps still running when the reply ends are stopped', () => {
    const entries = [
      { key: 'a', ...toolPreviewTurn('drive.list', null, { stepId: 's1', status: 'running' }) },
      { key: 'b', ...toolPreviewTurn('email.send_mail', 'to: a@b.c', { stepId: 's2', status: 'running' }) },
      { key: 'c', role: 'user' as const, content: 'hi' },
    ]
    const finished = withToolStepFinished(entries, { stepId: 's2', failed: true, resultSummary: 'to is required' })
    expect(finished[0]).toEqual(entries[0])
    expect(finished[1]).toMatchObject({ status: 'failed', resultSummary: 'to is required' })
    expect(finished[2]).toEqual(entries[2])
    const stopped = withRunningStepsStopped(finished)
    expect(stopped[0]).toMatchObject({ status: 'stopped' })
    expect(stopped[1]).toMatchObject({ status: 'failed' })
  })

  it('builds an approval card turn: the action in plain words, the request id, its status', () => {
    expect(
      approvalRequiredTurn({
        tool: 'website.publish_page',
        approvalId: 'apr-1',
        status: 'pending',
      }),
    ).toEqual({
      role: 'approval',
      tool: 'website.publish_page',
      approvalId: 'apr-1',
      status: 'pending',
      action: 'Publish a page of your website',
    })
  })

  it('words every gated tool in plain language; an unknown tool still names itself', () => {
    expect(approvalActionLabel('email.send_mail')).toBe('Send an email')
    expect(approvalActionLabel('repo.merge')).toBe('Merge agent work into the company repository')
    expect(approvalActionLabel('kernel.module_deactivate')).toBe('Switch off a module')
    expect(approvalActionLabel('custom.thing')).toBe('Run custom.thing')
  })

  it('marks one approval card decided, leaving every other entry untouched', () => {
    const entries = [
      {
        key: 'a',
        ...approvalRequiredTurn({ tool: 'repo.merge', approvalId: 'apr-1', status: 'pending' }),
      },
      {
        key: 'b',
        ...approvalRequiredTurn({ tool: 'repo.merge', approvalId: 'apr-2', status: 'pending' }),
      },
      { key: 'c', role: 'user' as const, content: 'hi' },
    ]
    const next = withApprovalStatus(entries, 'apr-2', 'approved')
    expect(next[0]).toEqual(entries[0])
    expect(next[1]).toMatchObject({ approvalId: 'apr-2', status: 'approved' })
    expect(next[2]).toEqual(entries[2])
  })

  it('folds tool.preview and approval.required progress events into transcript turns', () => {
    expect(
      nucleusTurnForProgressEvent({
        type: 'tool.preview',
        stepId: 's1',
        tool: 'email.send_mail',
        inputSummary: 'to: a@b.c',
      }),
    ).toEqual({
      role: 'tool_preview',
      tool: 'email.send_mail',
      inputSummary: 'to: a@b.c',
      stepId: 's1',
      status: 'running',
      resultSummary: null,
    })
    // The step's end updates its entry in place; it is never a turn or a status line of its own.
    const finished = { type: 'tool.finished', stepId: 's1', tool: 'email.send_mail', failed: false, resultSummary: null } as const
    expect(nucleusTurnForProgressEvent(finished)).toBeNull()
    expect(statusLabelForProgressEvent(finished)).toBeNull()
    expect(
      nucleusTurnForProgressEvent({
        type: 'approval.required',
        tool: 'brand.set_activate',
        approvalId: 'apr-7',
      }),
    ).toEqual({
      role: 'approval',
      tool: 'brand.set_activate',
      approvalId: 'apr-7',
      status: 'pending',
      action: 'Make a brand guideline set the active one',
    })
  })

  it("the model's reasoning becomes a reasoning step (never an empty one)", () => {
    expect(nucleusTurnForProgressEvent({ type: 'thinking', content: ' The user greets me. ' })).toEqual({
      role: 'reasoning',
      content: 'The user greets me.',
    })
    expect(nucleusTurnForProgressEvent({ type: 'thinking', content: '  ' })).toBeNull()
  })

  it('leaves every other progress event to the status line / final response', () => {
    expect(nucleusTurnForProgressEvent({ type: 'message_delta', content: 'Hel' })).toBeNull()
    expect(nucleusTurnForProgressEvent({ type: 'agent_progress', label: 'Working…' })).toBeNull()
    expect(nucleusTurnForProgressEvent({ type: 'tool_result', tool: 'x', preview: 'y' })).toBeNull()
  })
})

describe('nucleusTurnsFromPersisted', () => {
  it('wish e4b3ffab: a stored compaction marker comes back as the quiet marker, between the turns it sits between', () => {
    expect(
      nucleusTurnsFromPersisted(
        [
          { role: 'user', content: 'hello', metadata: null },
          { role: 'assistant', content: '', metadata: { variant: 'compaction' } },
          { role: 'assistant', content: 'hi', metadata: null },
        ],
        {},
      ),
    ).toEqual([
      { role: 'user', content: 'hello' },
      compactionTurn(),
      { role: 'assistant', content: 'hi' },
    ])
  })

  it('a saved user turn carries its message id (the Edit action names it)', () => {
    expect(
      nucleusTurnsFromPersisted([{ id: 'm-1', role: 'user', content: 'hello', metadata: null }], {}),
    ).toEqual([{ role: 'user', content: 'hello', messageId: 'm-1' }])
    expect(userTurn('hi', [], 'm-2')).toEqual({ role: 'user', content: 'hi', messageId: 'm-2' })
  })

  it('a user turn keeps its attached files (chips) — name, kind and size', () => {
    const attachments = [{ name: 'q3.pdf', kind: 'pdf' as const, sizeBytes: 4096 }]
    expect(
      nucleusTurnsFromPersisted(
        [
          { role: 'user', content: 'Summarise this.', metadata: { attachments } },
          { role: 'user', content: 'and this', metadata: null },
        ],
        {},
      ),
    ).toEqual([
      { role: 'user', content: 'Summarise this.', attachments },
      { role: 'user', content: 'and this' },
    ])
    expect(userTurn('see file', attachments)).toEqual({
      role: 'user',
      content: 'see file',
      attachments,
    })
  })

  it('a malformed stored attachment list fails loud', () => {
    expect(() =>
      nucleusTurnsFromPersisted(
        [{ role: 'user', content: 'x', metadata: { attachments: [{ name: 1 }] } }],
        {},
      ),
    ).toThrow()
  })

  it('a card saved without an id is linked to the pending request for its tool', () => {
    const turns = nucleusTurnsFromPersisted(
      [
        {
          role: 'assistant',
          content: '',
          metadata: { variant: 'approval_required', tool: 'website.publish_page' },
        },
      ],
      {},
      { 'website.publish_page': 'appr-1' },
    )
    expect(turns).toEqual([
      approvalRequiredTurn({
        tool: 'website.publish_page',
        approvalId: 'appr-1',
        status: 'pending',
      }),
    ])
  })

  it('restores the saved conversation: user + assistant turns, tool previews, approvals', () => {
    expect(
      nucleusTurnsFromPersisted(
        [
          { role: 'assistant', content: 'Welcome back.', metadata: null },
          { role: 'user', content: 'build my site', metadata: null },
          {
            role: 'assistant',
            content: 'pages',
            metadata: { variant: 'tool_preview', tool: 'site.create' },
          },
          {
            role: 'assistant',
            content: 'to: a@b.c',
            metadata: { variant: 'tool_preview', tool: 'email.send_mail', stepId: 's1', status: 'failed', resultSummary: 'to is required' },
          },
          {
            role: 'assistant',
            content: '',
            metadata: { variant: 'tool_preview', tool: 'drive.list', stepId: 's2', status: 'running' },
          },
          {
            role: 'assistant',
            content: '{"x":1}',
            metadata: { variant: 'tool_call', tool: 'site.create' },
          },
          { role: 'assistant', content: 'internal', metadata: { variant: 'thinking' } },
          {
            role: 'assistant',
            content: '',
            metadata: { variant: 'approval_required', tool: 'site.publish', approvalId: 'apr-1' },
          },
          { role: 'system', content: 'sys', metadata: null },
          { role: 'assistant', content: 'Queued for your approval.', metadata: null },
        ],
        { 'apr-1': 'pending' },
      ),
    ).toEqual([
      { role: 'assistant', content: 'Welcome back.' },
      { role: 'user', content: 'build my site' },
      { role: 'tool_preview', tool: 'site.create', inputSummary: 'pages', stepId: null, status: null, resultSummary: null },
      {
        role: 'tool_preview',
        tool: 'email.send_mail',
        inputSummary: 'to: a@b.c',
        stepId: 's1',
        status: 'failed',
        resultSummary: 'to is required',
      },
      // Stored while running: the reply ended before the tool did.
      { role: 'tool_preview', tool: 'drive.list', inputSummary: null, stepId: 's2', status: 'stopped', resultSummary: null },
      { role: 'reasoning', content: 'internal' },
      {
        role: 'approval',
        tool: 'site.publish',
        approvalId: 'apr-1',
        status: 'pending',
        action: 'Run site.publish',
      },
      { role: 'assistant', content: 'Queued for your approval.' },
    ])
  })

  it('a stored reply keeps what it cost; a malformed cost is a broken row', () => {
    const usage = { costUsd: 0.0042, tokens: 1234, modelCalls: 2 }
    expect(nucleusTurnsFromPersisted([{ role: 'assistant', content: 'Done.', metadata: { usage } }], {})).toEqual([
      { role: 'assistant', content: 'Done.', usage },
    ])
    expect(() =>
      nucleusTurnsFromPersisted([{ id: 'm1', role: 'assistant', content: 'Done.', metadata: { usage: { costUsd: -1 } } }], {}),
    ).toThrow(/malformed reply cost/)
  })

  it('a stored reply names its message, so its cost can be read again live', () => {
    const usage = { costUsd: 0.0042, tokens: 1234, modelCalls: 2, settled: false, parts: [] }
    expect(nucleusTurnsFromPersisted([{ id: 'r-1', role: 'assistant', content: 'Done.', metadata: { usage, trace: 't' } }], {})).toEqual([
      { role: 'assistant', content: 'Done.', usage, replyMessageId: 'r-1' },
    ])
    expect(assistantTurnFromResponse('Hi.', undefined, 'r-2')).toEqual({ role: 'assistant', content: 'Hi.', replyMessageId: 'r-2' })
  })

  it('a stored reply that ended its question at the budget keeps that mark (wish 8571682b); anything else there is a broken row', () => {
    expect(
      nucleusTurnsFromPersisted([{ id: 'r-1', role: 'assistant', content: 'Three of five.', metadata: { budgetEnd: 'steps' } }], {}),
    ).toEqual([{ role: 'assistant', content: 'Three of five.', replyMessageId: 'r-1', budgetEnd: 'steps' }])
    expect(assistantTurnFromResponse('Hi.', undefined, 'r-2', 'cost')).toEqual({
      role: 'assistant',
      content: 'Hi.',
      replyMessageId: 'r-2',
      budgetEnd: 'cost',
    })
    expect(assistantTurnFromResponse('Hi.', undefined, 'r-2', null)).toEqual({ role: 'assistant', content: 'Hi.', replyMessageId: 'r-2' })
    expect(() =>
      nucleusTurnsFromPersisted([{ id: 'r-3', role: 'assistant', content: 'Done.', metadata: { budgetEnd: 'tired' } }], {}),
    ).toThrow(/malformed budget end/)
  })

  it('names each part of a reply’s cost: the answer, a tool, background work by its task', () => {
    expect(replyCostPartLabel({ kind: 'answer', key: 'assistant.turn' })).toBe('Answer')
    expect(replyCostPartLabel({ kind: 'tool', key: 'some.tool_without_copy' })).toBe('some.tool_without_copy')
    expect(replyCostPartLabel({ kind: 'background', key: 'assistant.title' })).toBe('Naming the conversation')
    expect(replyCostPartLabel({ kind: 'background', key: 'not.a_task' })).toBe('not.a_task')
    expect(replyCostPartLabel({ kind: 'background', key: 'unattributed' })).toBe('Other model calls')
  })

  it('restores each approval card with its current kernel status (decided cards lose their buttons)', () => {
    const rows = [
      {
        role: 'assistant',
        content: '',
        metadata: { variant: 'approval_required', tool: 'repo.merge', approvalId: 'apr-1' },
      },
      {
        role: 'assistant',
        content: '',
        metadata: { variant: 'approval_required', tool: 'repo.merge', approvalId: 'apr-2' },
      },
      {
        role: 'assistant',
        content: '',
        metadata: { variant: 'approval_required', tool: 'repo.merge', approvalId: 'apr-3' },
      },
    ]
    expect(persistedApprovalIds(rows)).toEqual(['apr-1', 'apr-2', 'apr-3'])
    expect(
      nucleusTurnsFromPersisted(rows, { 'apr-1': 'pending', 'apr-2': 'approved' }).map((t) =>
        t.role === 'approval' ? t.status : null,
      ),
    ).toEqual(['pending', 'approved', 'unavailable'])
  })

  it('a card saved before approvals carried an id cannot be decided from the page', () => {
    const rows = [
      {
        role: 'assistant',
        content: '',
        metadata: { variant: 'approval_required', tool: 'repo.merge' },
      },
    ]
    expect(persistedApprovalIds(rows)).toEqual([])
    expect(nucleusTurnsFromPersisted(rows, {})).toEqual([
      {
        role: 'approval',
        tool: 'repo.merge',
        approvalId: null,
        status: 'unavailable',
        action: 'Merge agent work into the company repository',
      },
    ])
  })
})
