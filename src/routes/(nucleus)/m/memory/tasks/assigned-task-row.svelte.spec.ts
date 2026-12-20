import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { AssignedTaskView } from '$lib/server/memory/assigned-tasks/service'
import AssignedTaskRow from './assigned-task-row.svelte'

const task = (over: Partial<AssignedTaskView>): AssignedTaskView => ({
  id: 't1',
  title: 'Send the Q4 deck',
  context: 'The client wants it before the call.',
  dueOn: '2026-11-21',
  status: 'open',
  createdVia: 'assistant',
  createdAt: '2026-11-19T09:00:00.000Z',
  completedAt: null,
  assigner: { id: 'alex', name: 'Alex' },
  assignee: { id: 'ony', name: 'Ony' },
  project: null,
  role: 'assignee',
  update: { kind: 'assigned', at: '2026-11-19T09:00:00.000Z' },
  comments: [],
  ...over,
})

/** Memory › Tasks: a task assigned between members, as a row of the grouped list (owner 2026-12-20). */
describe('Memory › Tasks: an assigned task row', () => {
  it('the assignee sees who gave it and the due day, ticks it done, and opens it to its context', async () => {
    render(AssignedTaskRow, { task: task({}) })
    await expect.element(page.getByText('Send the Q4 deck', { exact: true })).toBeInTheDocument()
    await expect
      .element(page.getByTestId('assigned-task-meta'))
      .toHaveTextContent('From Alex · via the assistant · due 21 Nov 2026')
    await expect.element(page.getByTestId('assigned-task-done')).toBeInTheDocument()
    await expect.element(page.getByTestId('assigned-task-context')).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Details of Send the Q4 deck' }).click()
    await expect
      .element(page.getByTestId('assigned-task-context'))
      .toHaveTextContent('The client wants it before the call.')
  })

  it('the assigner sees the completion and the comment as new, with Got it — and no Done of their own', async () => {
    render(AssignedTaskRow, {
      task: task({
        role: 'assigner',
        status: 'done',
        completedAt: '2026-11-19T11:00:00.000Z',
        update: { kind: 'completed', at: '2026-11-19T11:00:00.000Z' },
        comments: [{ id: 'c1', author: { id: 'ony', name: 'Ony' }, body: 'Sent with pricing.', at: '2026-11-19T10:00:00.000Z' }],
      }),
      formError: { taskId: 't1', error: "'Send the Q4 deck' is already done.", agent: null },
    })
    await expect
      .element(page.getByTestId('assigned-task-meta'))
      .toHaveTextContent('To Ony · via the assistant · due 21 Nov 2026 · done')
    await expect.element(page.getByTestId('assigned-task-update')).toHaveTextContent("Ony completed 'Send the Q4 deck'")
    // A failed form opens the row by itself, so its message is seen.
    await expect.element(page.getByTestId('assigned-task-comment')).toHaveTextContent(/Ony.*Sent with pricing\./)
    await expect.element(page.getByTestId('assigned-task-seen')).toBeInTheDocument()
    await expect.element(page.getByTestId('assigned-task-done')).not.toBeInTheDocument()
    await expect.element(page.getByRole('alert')).toHaveTextContent('already done')
  })

  it('forms post to the given page actions', async () => {
    const screen = render(AssignedTaskRow, { task: task({ update: null }), action: '/m/memory/tasks' })
    await page.getByRole('button', { name: 'Details of Send the Q4 deck' }).click()
    const forms = [...screen.container.querySelectorAll('form')].map((f) => f.getAttribute('action'))
    expect(forms).toEqual(['/m/memory/tasks?/complete', '/m/memory/tasks?/comment'])
    await expect.element(page.getByTestId('assigned-task-seen')).not.toBeInTheDocument()
  })
})
