import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * Questions left the Projects area for Messages (wish b3333130): the Messages
 * sidebar links the questions page, which keeps its /m/memory/questions address.
 */
describe('Messages links the questions page', () => {
  it('has a Questions link in its conversation list', () => {
    const page = readFileSync('modules/messages/routes/messages/+page.svelte', 'utf8')
    expect(page).toMatch(/href=\{resolve\('\/m\/memory\/questions'\)\}[\s\S]*data-testid="messages-questions-link"/)
  })

  it('a DM with one person shows that person’s questions in its header', () => {
    const page = readFileSync('modules/messages/routes/messages/+page.svelte', 'utf8')
    expect(page).toMatch(/dmWith\.length === 1 && dmWith\[0\]\.kind === 'human'[\s\S]*<DmQuestions\s+person=\{dmWith\[0\]\}/)
  })

  it('answering in the DM pop-up goes through questions.answer (/answer), and the sidebar says “Questions to members”', () => {
    const page = readFileSync('modules/messages/routes/messages/+page.svelte', 'utf8')
    expect(page).toMatch(/answer=\{\(questionId, text\) => answerDmQuestion\(dmWith\[0\]\.id, questionId, text\)\}/)
    expect(page).toContain('/answer`')
    expect(page).toMatch(/data-testid="messages-questions-link"[\s\S]*msg\.messages_questions_to_members\(\)/)
  })
})
