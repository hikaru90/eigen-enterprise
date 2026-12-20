import { expect, test } from './e2e-test'
import { registerUser } from './release-helpers'
import { gotoHydrated } from './test-helpers'

const TEST_PROJECT = 'QA Test Project'
const UNASSIGNED_TASK = 'Remember to buy milk and eggs from the grocery store'

/**
 * Memory › Tasks (its own tab since 2026-12-20): a task in no project is listed under the Inbox
 * (the todos' Inbox, plan/phase-projects-gtd.md) with Assign; choosing a project
 * in the dialog files it there at once.
 *
 * The task comes in through My todos' own "Add a task" field (the person
 * says it is a task, so no model has to classify it — the mock gateway cannot),
 * Platform
 * credits and the PayPal top-up are gone from the product (no /api/billing),
 * so the spec no longer buys any.
 */
test.describe('Projects: unassigned task assignment @qa', () => {
  test.describe.configure({ mode: 'serial', timeout: 300_000 })

  test('assign task from No project section removes it and shows under project', async ({
    page,
    context,
  }) => {
    await test.step('register', async () => {
      await registerUser(context, page, { emailDomain: 'example.com' })
      // nucleus: post-auth lands on /
      await expect(page).toHaveURL(/:\d+\/$/)
      await gotoHydrated(page, '/m/memory/capture')
    })

    await test.step('create a project via API', async () => {
      const res = await page.request.post('/api/timeline/projects', {
        data: { label: TEST_PROJECT, status: 'active' },
      })
      expect(res.ok(), await res.text()).toBeTruthy()
    })

    await test.step('add a task in no project from My todos', async () => {
      await gotoHydrated(page, '/m/memory/tasks')
      const todos = page.getByTestId('projects-todos')
      const field = todos.getByTestId('timeline-add-task').getByRole('textbox')
      await field.fill(UNASSIGNED_TASK)
      await field.press('Enter')
      // Listed once in the unified todo list with inline Mark done and Assign.
      await expect(todos.getByRole('button', { name: `Mark done: ${UNASSIGNED_TASK}` })).toHaveCount(1, {
        timeout: 30_000,
      })
    })

    const todos = page.getByTestId('projects-todos')
    const row = todos.getByRole('option').filter({ hasText: UNASSIGNED_TASK })

    await test.step('the unassigned task row has an inline Assign button', async () => {
      await expect(row.getByRole('button', { name: 'Assign' })).toBeVisible({ timeout: 30_000 })
    })

    await test.step('Assign → pick the project in the dialog', async () => {
      await row.getByRole('button', { name: 'Assign' }).click()
      // By name: the todos' toolbar keeps its collapsed "Search tasks…" control (a non-modal
      // role="dialog") on the page the whole time; the modal Assign dialog is the one to drive.
      const dialog = page.getByRole('dialog', { name: 'Assign to project' })
      await expect(dialog).toBeVisible()
      // Choosing a project files the task at once and closes the dialog.
      await dialog.getByRole('button', { name: new RegExp(TEST_PROJECT) }).click()
      await expect(dialog).toBeHidden({ timeout: 10_000 })
    })

    await test.step('it keeps its row, drops Assign, and belongs to the project', async () => {
      await expect(row.getByRole('button', { name: 'Assign' })).toHaveCount(0, { timeout: 10_000 })
      const res = await page.request.get('/api/temporal-events?author=user')
      expect(res.ok()).toBeTruthy()
      const body = (await res.json()) as {
        items?: Array<{ semanticSummary: string; projectEntityId: string | null }>
      }
      const task = body.items?.find((t) => t.semanticSummary?.includes('buy milk'))
      expect(task, JSON.stringify(body.items?.map((t) => t.semanticSummary))).toBeTruthy()
      expect(task!.projectEntityId).toBeTruthy()
    })
  })
})
