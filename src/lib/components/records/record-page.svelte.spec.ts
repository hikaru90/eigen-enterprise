import { createRawSnippet } from 'svelte'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import RecordPage from './record-page.svelte'
import RecordTimeline from './record-timeline.svelte'
import { ATTRS, byCss, ROWS } from './spec-fixtures'
import type { TimelineItem } from './types'

const record = ROWS[0]
const text = (html: string) => createRawSnippet(() => ({ render: () => html }))

function setup(extra: Record<string, unknown> = {}) {
  const onEdit = vi.fn()
  const onAcceptSuggestion = vi.fn()
  const onDismissSuggestion = vi.fn()
  render(RecordPage, {
    record,
    attributes: ATTRS,
    objectLabel: 'Opportunity',
    onEdit,
    suggestions: [{ attribute: 'close', value: '2027-01-31', source: 'From the call on 14 Dec' }],
    onAcceptSuggestion,
    onDismissSuggestion,
    actions: text('<button type="button">Compose email</button>'),
    activity: text('<p>The activity</p>'),
    notes: text('<p>The notes</p>'),
    lists: text('<p>The lists</p>'),
    ...extra,
  })
  return { onEdit, onAcceptSuggestion, onDismissSuggestion }
}

describe('RecordPage', () => {
  it('heads the page with the record, its kind and the quick actions', async () => {
    setup()
    await expect.element(page.getByRole('heading', { level: 2, name: 'Kestrel rollout' })).toBeVisible()
    await expect.element(page.getByText('Opportunity', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Compose email' })).toBeVisible()
  })

  it('shows the system attributes as read-only highlights, and the rest as Details', async () => {
    setup()
    const highlights = page.getByTestId('record-highlight')
    expect(highlights.all().map((h) => h.element().getAttribute('data-attribute'))).toEqual(['last', 'knows'])
    await expect.element(highlights.first()).toHaveTextContent('Dec 14, 2026')
    const fields = page.getByTestId('record-field').all().map((f) => f.element().getAttribute('data-attribute'))
    expect(fields).not.toContain('last')
    expect(fields).toContain('value')
  })

  it('edits a field with the table editors', async () => {
    const { onEdit } = setup()
    await page.getByRole('button', { name: /^Edit Next step/ }).click()
    await page.getByTestId('records-editor-input').fill('Countersign')
    await userEvent.keyboard('{Enter}')
    expect(onEdit).toHaveBeenCalledWith('d1', 'next', 'Countersign')
  })

  it('saves a date chosen in the calendar, and closes', async () => {
    const { onEdit } = setup()
    await byCss('[data-testid="record-field"][data-attribute="close"]').getByRole('button').first().click()
    await expect.element(page.getByTestId('records-editor-input')).toBeInTheDocument()
    ;(document.querySelector('[data-slot=date-field-open]') as HTMLButtonElement).click()
    await expect.element(page.getByTestId('records-editor-input-calendar')).toBeVisible()
    await userEvent.click(document.querySelectorAll('[data-bits-day]:not([data-outside-month])')[9]!)
    expect(onEdit).toHaveBeenCalledOnce()
    expect(onEdit).toHaveBeenCalledWith('d1', 'close', expect.stringMatching(/^\d{4}-\d{2}-10$/))
    await expect.element(page.getByTestId('records-edit-popover')).not.toBeInTheDocument()
  })

  it('never offers to edit a read-only or AI field', async () => {
    setup()
    const summary = byCss('[data-testid="record-field"][data-attribute="summary"]')
    await expect.element(summary).toHaveTextContent('Rollout for 40 seats')
    await expect.element(summary.getByRole('button')).not.toBeInTheDocument()
  })

  it('shows an AI suggestion under its field with Accept and Dismiss', async () => {
    const { onAcceptSuggestion, onDismissSuggestion } = setup()
    const suggestion = page.getByTestId('record-suggestion')
    await expect.element(suggestion).toHaveTextContent('Jan 31, 2027')
    await expect.element(suggestion).toHaveTextContent('From the call on 14 Dec')
    await page.getByTestId('record-suggestion-accept').click()
    expect(onAcceptSuggestion).toHaveBeenCalledWith({ attribute: 'close', value: '2027-01-31', source: 'From the call on 14 Dec' })
    await page.getByTestId('record-suggestion-dismiss').click()
    expect(onDismissSuggestion).toHaveBeenCalledOnce()
  })

  it('has a tab per snippet given, Activity first, switched by click and arrow keys', async () => {
    setup()
    const tabs = page.getByRole('tab')
    expect(tabs.all().map((t) => t.element().textContent?.trim())).toEqual(['Activity', 'Notes', 'Lists'])
    await expect.element(page.getByRole('tabpanel')).toHaveTextContent('The activity')
    await page.getByRole('tab', { name: 'Notes' }).click()
    await expect.element(page.getByRole('tabpanel')).toHaveTextContent('The notes')
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(page.getByRole('tab', { name: 'Lists' })).toHaveFocus()
    await expect.element(page.getByRole('tabpanel')).toHaveTextContent('The lists')
  })
})

describe('RecordTimeline', () => {
  const items: TimelineItem[] = [
    { id: '1', kind: 'mail', at: '2026-12-15T09:12:00', title: 'Re: Rollout plan', by: 'Ines Hartmann', detail: 'Can we talk Thursday?', href: '/m/email/1' },
    { id: '2', kind: 'stage', at: '2026-12-15T08:40:00', title: 'Moved to Proposal', by: 'Mara Lind' },
    { id: '3', kind: 'call', at: '2026-12-14T11:20:00', title: 'Pricing call' },
    { id: '4', kind: 'note', at: '2026-12-01T10:00:00', title: 'Budget sits with Operations' },
  ]

  it('lists activity newest first, by day, with who and a link', async () => {
    render(RecordTimeline, { items: [...items].reverse(), today: '2026-12-15' })
    const sections = page.getByRole('region')
    expect(sections.all().map((s) => s.element().getAttribute('aria-label'))).toEqual(['Today', 'Yesterday', 'Dec 1, 2026'])
    const rows = page.getByTestId('record-timeline-item')
    expect(rows.all().map((r) => r.element().getAttribute('data-kind'))).toEqual(['mail', 'stage', 'call', 'note'])
    await expect.element(page.getByRole('link', { name: 'Re: Rollout plan' })).toHaveAttribute('href', '/m/email/1')
    await expect.element(rows.first()).toHaveTextContent('by Ines Hartmann')
  })

  it('says when there is nothing yet', async () => {
    render(RecordTimeline, { items: [] })
    await expect.element(page.getByTestId('record-timeline-empty')).toHaveTextContent('No activity yet.')
  })
})
