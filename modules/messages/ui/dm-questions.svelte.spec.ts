import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import DmQuestions, { type DmQuestion } from './dm-questions.svelte'

const alex = { id: 'alex', name: 'Alex' }
const q = (id: string, text: string, mine: boolean, extra: Partial<DmQuestion> = {}): DmQuestion => ({
  id,
  text,
  mine,
  forMe: !mine,
  answers: [],
  ...extra,
})
const noop = vi.fn(async () => {})

describe('dm-questions.svelte (questions to members, a pop-up inside Messages)', () => {
  it('is labelled “Questions to members” and opens a dialog, not a page', async () => {
    const load = vi.fn(async () => [q('q1', 'Deck ready?', true), q('q2', 'Invoice sent?', false)])
    render(DmQuestions, { person: alex, load, ask: noop, answer: noop })
    const button = page.getByTestId('messages-dm-questions')
    await expect.element(button).toHaveTextContent('Questions to members')
    await expect.element(page.getByTestId('messages-dm-questions-count')).toHaveTextContent('2')
    expect(load).toHaveBeenCalledWith('alex')
    await button.click()
    const dialog = page.getByRole('dialog', { name: 'Questions to members' })
    await expect.element(dialog).toBeVisible()
    await expect.element(dialog).toHaveTextContent('Between you and Alex. You stay in Messages.')
    const items = page.getByTestId('messages-dm-question')
    await expect.element(items.nth(0)).toHaveTextContent('You asked Deck ready?')
    await expect.element(items.nth(1)).toHaveTextContent('Alex asked Invoice sent?')
    await expect.element(page.getByTestId('messages-dm-questions-all')).toHaveAttribute('href', '/m/memory/questions')
  })

  it('Esc closes the dialog and focus starts inside it', async () => {
    render(DmQuestions, { person: alex, load: async () => [], ask: noop, answer: noop })
    await page.getByTestId('messages-dm-questions').click()
    const dialog = page.getByRole('dialog', { name: 'Questions to members' })
    await expect.element(dialog).toBeVisible()
    expect(dialog.element().contains(document.activeElement)).toBe(true)
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('answers a question addressed to you right in the dialog', async () => {
    let list = [q('q2', 'Invoice sent?', false), q('q1', 'Deck ready?', true)]
    const load = vi.fn(async () => [...list])
    const answer = vi.fn(async (id: string, text: string) => {
      list = list.map((x) => (x.id === id ? { ...x, forMe: false, answers: [{ id: 'a1', text }] } : x))
    })
    render(DmQuestions, { person: alex, load, ask: noop, answer })
    await page.getByTestId('messages-dm-questions').click()
    // Only the question Alex asked you has an answer box.
    await expect.element(page.getByTestId('messages-dm-questions-answer')).toBeVisible()
    expect(page.getByTestId('messages-dm-questions-answer').elements()).toHaveLength(1)
    await page.getByRole('textbox', { name: 'Your answer to: Invoice sent?' }).fill('Yes, Monday.')
    await page.getByRole('button', { name: 'Answer', exact: true }).click()
    expect(answer).toHaveBeenCalledWith('q2', 'Yes, Monday.')
    await expect.element(page.getByTestId('messages-dm-questions-answered')).toHaveTextContent('Answered. Alex sees it under the question.')
    await expect.element(page.getByTestId('messages-dm-questions-answer')).not.toBeInTheDocument()
  })

  it('a failed answer is said out loud', async () => {
    const answer = vi.fn(async () => {
      throw new Error('closed')
    })
    render(DmQuestions, { person: alex, load: async () => [q('q2', 'Invoice sent?', false)], ask: noop, answer })
    await page.getByTestId('messages-dm-questions').click()
    await page.getByRole('textbox', { name: 'Your answer to: Invoice sent?' }).fill('Yes')
    await page.getByRole('button', { name: 'Answer', exact: true }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Could not save the answer: closed')
  })

  it('asks the person in place and reloads the list', async () => {
    const list: DmQuestion[] = []
    const load = vi.fn(async () => [...list])
    const ask = vi.fn(async (_id: string, text: string) => void list.push(q('q3', text, true)))
    render(DmQuestions, { person: alex, load, ask, answer: noop })
    await page.getByTestId('messages-dm-questions').click()
    await expect.element(page.getByTestId('messages-dm-questions-empty')).toHaveTextContent('No open questions between you two.')
    await page.getByRole('textbox', { name: 'Ask Alex a question' }).fill('Lunch Friday?')
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    expect(ask).toHaveBeenCalledWith('alex', 'Lunch Friday?')
    await expect.element(page.getByTestId('messages-dm-questions-asked')).toHaveTextContent('Asked. Alex finds it under Questions to members.')
    await expect.element(page.getByTestId('messages-dm-question')).toHaveTextContent('Lunch Friday?')
    await expect.element(page.getByTestId('messages-dm-questions-count')).toHaveTextContent('1')
  })

  it('a failed ask is said out loud', async () => {
    const ask = vi.fn(async () => {
      throw new Error('Only members')
    })
    render(DmQuestions, { person: alex, load: async () => [], ask, answer: noop })
    await page.getByTestId('messages-dm-questions').click()
    await page.getByRole('textbox', { name: 'Ask Alex a question' }).fill('Q?')
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Could not ask the question: Only members')
  })
})
