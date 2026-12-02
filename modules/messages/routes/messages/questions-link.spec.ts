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
})
