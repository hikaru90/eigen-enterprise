import { describe, expect, it } from 'vitest'
import { buildInbox, type InboxDeps } from './inbox'

const NOW = new Date('2026-12-03T10:00:00.000Z')

function deps(active: string[], answers: Record<string, (input: Record<string, unknown>) => unknown>): InboxDeps & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    admin: false,
    now: () => NOW,
    active: async (id) => active.includes(id),
    run: async <T,>(tool: string, input: unknown) => {
      calls.push(tool)
      const answer = answers[tool]
      if (!answer) throw new Error(`unexpected tool ${tool}`)
      return answer(input as Record<string, unknown>) as T
    },
  }
}

describe('buildInbox (dashboard.inbox, wish 57d4249f)', () => {
  it('a switched-off module is null and its tools are never run', async () => {
    const d = deps([], {})
    expect(await buildInbox(d)).toEqual({ messages: null, coworkers: null, calls: null, today: null, email: null, drive: null, recap: null, security: null, failed: [] })
    expect(d.calls).toEqual([])
  })

  it('security: the open findings and when they were checked, for the owner and admins only', async () => {
    const answers = {
      'security.status': () => ({ counts: { critical: 1, attention: 2, unknown: 3, ok: 9, accepted: 1 }, lastCheckedAt: '2026-12-03T03:00:00.000Z' }),
    }
    expect((await buildInbox({ ...deps([], answers), admin: true })).security).toEqual({
      critical: 1,
      attention: 2,
      unknown: 3,
      checkedAt: '2026-12-03T03:00:00.000Z',
      href: '/settings/security',
    })
    const member = deps([], answers)
    expect((await buildInbox(member)).security).toBeNull()
    expect(member.calls).toEqual([])
  })

  it('messages: the unread total and the conversations with unread, newest message first, linked', async () => {
    const d = deps(['messages'], {
      'messages.list_channels': () => ({
        conversations: [
          { id: 'c1', title: 'general', unread: 2 },
          { id: 'c2', title: 'Ana', unread: 0 },
          { id: 'c3', title: 'sales', unread: 1 },
        ],
      }),
      'messages.read': (input) => ({
        messages: [
          input.conversation_id === 'c1'
            ? { authorName: 'Ben', body: 'hi', createdAt: '2026-12-03T08:00:00.000Z', deleted: false }
            : { authorName: 'Cy', body: 'deal', createdAt: '2026-12-03T09:00:00.000Z', deleted: false },
        ],
      }),
    })
    const inbox = await buildInbox(d)
    expect(inbox.messages).toEqual({
      unread: 3,
      conversations: [
        { conversationId: 'c3', title: 'sales', unread: 1, author: 'Cy', text: 'deal', at: '2026-12-03T09:00:00.000Z', href: '/messages?c=c3' },
        { conversationId: 'c1', title: 'general', unread: 2, author: 'Ben', text: 'hi', at: '2026-12-03T08:00:00.000Z', href: '/messages?c=c1' },
      ],
    })
  })

  it('messages: none unread is an empty list, not null', async () => {
    const d = deps(['messages'], { 'messages.list_channels': () => ({ conversations: [{ id: 'c1', title: 'x', unread: 0 }] }) })
    expect((await buildInbox(d)).messages).toEqual({ unread: 0, conversations: [] })
  })

  it("co-workers: their finished work of the last 7 days, newest first, linked to the thread or task", async () => {
    const d = deps(['coworkers'], {
      'coworkers.list': () => ({ coworkers: [{ id: 'w1', name: 'Rita', enabled: true }] }),
      'coworkers.runs': () => ({
        runs: [
          { id: 'r1', triggerKind: 'rhythm', status: 'done', endedAt: '2026-12-02T10:00:00.000Z', threadUrl: '/messages?c=a&t=b', taskUrl: null },
          { id: 'r2', triggerKind: 'mention', status: 'running', endedAt: null, threadUrl: null, taskUrl: null },
          { id: 'r3', triggerKind: 'assignment', status: 'done', endedAt: '2026-11-01T10:00:00.000Z', threadUrl: null, taskUrl: '/t' },
        ],
      }),
    })
    expect((await buildInbox(d)).coworkers).toEqual({
      work: [
        { runId: 'r1', coworkerId: 'w1', coworkerName: 'Rita', trigger: 'rhythm', status: 'done', at: '2026-12-02T10:00:00.000Z', href: '/messages?c=a&t=b' },
      ],
    })
  })

  it('calls: live and scheduled-ahead calls are upcoming; ended ones with a recap list who was in them, when, and the one-line topic (owner 2026-12-21)', async () => {
    const ann = { name: 'Ann', guest: false, joinedAt: '2026-12-02T09:00:00.000Z' }
    const d = deps(['calls'], {
      'calls.list': () => ({
        calls: [
          { id: 'k1', title: 'Standup', state: 'scheduled', scheduledStart: '2026-12-03T11:00:00.000Z', startedAt: '2026-12-01T00:00:00.000Z', endedAt: null, participants: [] },
          { id: 'k2', title: 'Live', state: 'active', scheduledStart: null, startedAt: '2026-12-03T09:50:00.000Z', endedAt: null, participants: [ann] },
          {
            id: 'k3',
            title: 'Review',
            state: 'ended',
            scheduledStart: null,
            startedAt: '2026-12-02T09:00:00.000Z',
            endedAt: '2026-12-02T10:00:00.000Z',
            // Invited but never came in: not "in the call".
            participants: [ann, { name: 'kim@acme.io', guest: true, joinedAt: '2026-12-02T09:05:00.000Z' }, { name: 'Ben', guest: false, joinedAt: null }],
          },
          { id: 'k4', title: 'Old', state: 'ended', scheduledStart: null, startedAt: '2026-12-01T09:00:00.000Z', endedAt: '2026-12-01T10:00:00.000Z', participants: [ann] },
          { id: 'k5', title: 'Before topics', state: 'ended', scheduledStart: null, startedAt: '2026-12-02T07:00:00.000Z', endedAt: '2026-12-02T08:00:00.000Z', participants: [ann] },
        ],
        summaries: { k3: 'What happened: a long recap.', k4: null, k5: 'An older recap.' },
        topics: { k3: 'The launch plan and its date.' },
      }),
    })
    expect((await buildInbox(d)).calls).toEqual({
      upcoming: [
        { callId: 'k2', title: 'Live', state: 'active', at: '2026-12-03T09:50:00.000Z', href: '/calls/k2' },
        { callId: 'k1', title: 'Standup', state: 'scheduled', at: '2026-12-03T11:00:00.000Z', href: '/calls/k1' },
      ],
      recaps: [
        {
          callId: 'k3',
          title: 'Review',
          recap: 'What happened: a long recap.',
          startedAt: '2026-12-02T09:00:00.000Z',
          at: '2026-12-02T10:00:00.000Z',
          people: [
            { name: 'Ann', guest: false },
            { name: 'kim@acme.io', guest: true },
          ],
          topic: 'The launch plan and its date.',
          href: '/calls/k3',
        },
        { callId: 'k5', title: 'Before topics', recap: 'An older recap.', startedAt: '2026-12-02T07:00:00.000Z', at: '2026-12-02T08:00:00.000Z', people: [{ name: 'Ann', guest: false }], topic: null, href: '/calls/k5' },
      ],
    })
  })

  it("today: the calendar's occurrences of the day, linked to that day", async () => {
    const d = deps(['calendar'], {
      'calendar.list': (input) => {
        expect(input).toEqual({ from: '2026-12-03T00:00:00.000Z', to: '2026-12-04T00:00:00.000Z' })
        return { occurrences: [{ key: 'e1', title: 'Lunch', start: '2026-12-03T12:00:00.000Z', end: '2026-12-03T13:00:00.000Z', allDay: false, ownerName: 'Me' }] }
      },
    })
    expect((await buildInbox(d)).today).toEqual({
      date: '2026-12-03',
      events: [{ key: 'e1', title: 'Lunch', at: '2026-12-03T12:00:00.000Z', end: '2026-12-03T13:00:00.000Z', allDay: false, ownerName: 'Me', href: '/m/calendar?date=2026-12-03' }],
    })
  })

  it('email: unread across my mailboxes and the newest unread inbox mail, linked', async () => {
    const d = deps(['email'], {
      'email.mailbox_list': () => ({
        mailboxes: [
          { id: 'b1', disabled: false, folders: { inbox: { total: 9, unread: 2 } } },
          { id: 'b2', disabled: false, folders: { inbox: { total: 1, unread: 0 } } },
        ],
      }),
      'email.mail_list': (input) => {
        expect(input).toEqual({ mailboxId: 'b1', folder: 'inbox', filter: 'unread', sort: 'newest' })
        // email.mail_list hands `from` as the stored address object (MailPerson), not a string.
        return {
          messages: [
            { id: 'm1', from: { name: 'Ann Lee', address: 'a@x.io' }, subject: 'Offer', receivedAt: '2026-12-03T07:00:00.000Z' },
            { id: 'm2', from: { name: null, address: 'b@x.io' }, subject: 'Hi', receivedAt: '2026-12-03T06:00:00.000Z' },
          ],
        }
      },
    })
    expect((await buildInbox(d)).email).toEqual({
      unread: 2,
      newest: [
        { messageId: 'm1', from: 'Ann Lee', subject: 'Offer', at: '2026-12-03T07:00:00.000Z', href: '/m/email/inbox?box=b1&m=m1' },
        { messageId: 'm2', from: 'b@x.io', subject: 'Hi', at: '2026-12-03T06:00:00.000Z', href: '/m/email/inbox?box=b1&m=m2' },
      ],
    })
  })

  it('drive: files added or changed in the last 7 days, at the top level and shared with me, newest first', async () => {
    const d = deps(['drive'], {
      'drive.list': () => ({
        items: [
          { type: 'file', id: 'f1', name: 'Plan.md', updatedAt: '2026-12-02T10:00:00.000Z', trashedAt: null },
          { type: 'folder', id: 'd1', name: 'Docs', updatedAt: '2026-12-03T10:00:00.000Z', trashedAt: null },
          { type: 'file', id: 'f2', name: 'Old.md', updatedAt: '2026-10-01T10:00:00.000Z', trashedAt: null },
        ],
      }),
      'drive.shared_with_me': () => ({ items: [{ type: 'file', id: 'f3', name: 'Deck.pptx', updatedAt: '2026-12-03T09:00:00.000Z', trashedAt: null }] }),
    })
    expect((await buildInbox(d)).drive).toEqual({
      added: 2,
      newest: [
        { fileId: 'f3', name: 'Deck.pptx', at: '2026-12-03T09:00:00.000Z', href: '/drive/file/f3' },
        { fileId: 'f1', name: 'Plan.md', at: '2026-12-02T10:00:00.000Z', href: '/drive/file/f1' },
      ],
    })
  })

  it('recap: the member’s latest daily recap and when the next one comes, read through recap.latest', async () => {
    const latest = { enabled: true, timeZone: 'Europe/Berlin', latest: { day: '2026-12-03', text: 'Quiet day.', at: '2026-12-03T07:00:00.000Z' }, nextAt: '2026-12-04T07:00:00.000Z' }
    const d = deps(['recap'], { 'recap.latest': () => latest })
    expect((await buildInbox(d)).recap).toEqual(latest)
    expect(d.calls).toEqual(['recap.latest'])
  })

  it('a section whose read throws is reported in failed (its card shows the error); the other sections still load', async () => {
    const latest = { enabled: true, timeZone: null, latest: null, nextAt: null }
    const d = deps(['drive', 'recap'], {
      'drive.list': () => {
        throw new Error('drive store down')
      },
      'recap.latest': () => latest,
    })
    const inbox = await buildInbox(d)
    expect(inbox.recap).toEqual(latest)
    expect(inbox.drive).toBeNull()
    expect(inbox.failed).toHaveLength(1)
    expect(inbox.failed[0]).toMatchObject({
      section: 'drive',
      error: expect.any(String),
      agent: expect.objectContaining({ tool: 'dashboard.inbox', cause: expect.stringContaining('drive store down') }),
    })
  })
})
