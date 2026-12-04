import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import DmQuestions, { type DmQuestion } from './dm-questions.svelte'

const alex = { id: 'alex', name: 'Alex' }
const q = (id: string, text: string, mine: boolean): DmQuestion => ({ id, text, mine, answers: [] })

describe('dm-questions.svelte (questions in a DM)', () => {
  it('shows the count of open questions between the two and lists who asked what', async () => {
    const load = vi.fn(async () => [q('q1', 'Deck ready?', true), q('q2', 'Invoice sent?', false)])
    render(DmQuestions, { person: alex, load, ask: vi.fn() })
    await expect.element(page.getByTestId('messages-dm-questions-count')).toHaveTextContent('2')
    expect(load).toHaveBeenCalledWith('alex')
    await page.getByRole('button', { name: 'Questions between you and Alex' }).click()
    const items = page.getByTestId('messages-dm-question')
    await expect.element(items.nth(0)).toHaveTextContent('You asked Deck ready?')
    await expect.element(items.nth(1)).toHaveTextContent('Alex asked Invoice sent?')
    await expect.element(page.getByTestId('messages-dm-questions-all')).toHaveAttribute('href', '/m/memory/questions')
  })

  it('asks the person in place and reloads the list', async () => {
    const list: DmQuestion[] = []
    const load = vi.fn(async () => [...list])
    const ask = vi.fn(async (_id: string, text: string) => void list.push(q('q3', text, true)))
    render(DmQuestions, { person: alex, load, ask })
    await page.getByTestId('messages-dm-questions').click()
    await expect.element(page.getByTestId('messages-dm-questions-empty')).toHaveTextContent('No open questions between you two.')
    await page.getByRole('textbox', { name: 'Ask Alex a question' }).fill('Lunch Friday?')
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    expect(ask).toHaveBeenCalledWith('alex', 'Lunch Friday?')
    await expect.element(page.getByTestId('messages-dm-questions-asked')).toHaveTextContent('Asked. Alex finds it under Questions.')
    await expect.element(page.getByTestId('messages-dm-question')).toHaveTextContent('Lunch Friday?')
    await expect.element(page.getByTestId('messages-dm-questions-count')).toHaveTextContent('1')
  })

  it('a failed ask is said out loud', async () => {
    const ask = vi.fn(async () => {
      throw new Error('Only members')
    })
    render(DmQuestions, { person: alex, load: async () => [], ask })
    await page.getByTestId('messages-dm-questions').click()
    await page.getByRole('textbox', { name: 'Ask Alex a question' }).fill('Q?')
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Could not ask the question: Only members')
  })
})
