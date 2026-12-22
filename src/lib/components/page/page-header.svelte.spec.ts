import { createRawSnippet } from 'svelte'
import { compile } from 'tailwindcss'
import preflight from 'tailwindcss/preflight.css?raw'
import theme from 'tailwindcss/theme.css?raw'
import { afterEach, describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { ASSISTANT_TABS } from '$lib/shell/area-nav'
import PageHeader from './page-header.svelte'

/**
 * The title slot's geometry is CSS, and the component config runs without the Tailwind plugin, so
 * the geometry spec compiles the real Tailwind utilities for every class on the page and injects
 * them (as brain-page-scroll.svelte.spec.ts does): the header is laid out as in the app.
 */
let style: HTMLStyleElement | null = null
async function applyTailwind(): Promise<void> {
  const classes = new Set<string>()
  for (const el of document.querySelectorAll<HTMLElement>('[class]')) {
    for (const c of el.getAttribute('class')?.split(/\s+/) ?? []) if (c) classes.add(c)
  }
  // The kit's size tokens (src/routes/layout.css :root, owner 2026-12-21) the title row is built from.
  const kit = ':root { --control-h: 2rem; --icon: 1rem; --title-row-h: 5rem; }'
  const compiler = await compile(`${theme}\n${preflight}\n${kit}\n@tailwind utilities;`)
  style?.remove()
  style = document.createElement('style')
  style.textContent = compiler.build([...classes])
  document.head.append(style)
}

describe('page-header: the one page frame', () => {
  afterEach(() => {
    style?.remove()
    style = null
  })

  it('renders the title as h1, the description and tabs below, and no badge for a part that is on', async () => {
    render(PageHeader, {
      props: {
        title: 'Assistant',
        description: 'What the assistant did.',
        status: { label: 'Active', on: true },
        tabs: ASSISTANT_TABS,
        current: 'activity',
        navTestId: 'assistant-area-nav',
        tabTestId: (id: string) => `assistant-nav-${id}`,
      },
    })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Assistant' })).toBeVisible()
    await expect
      .element(page.getByTestId('page-description'))
      .toHaveTextContent('What the assistant did.')
    await expect.element(page.getByTestId('module-status')).not.toBeInTheDocument()
    await expect
      .element(page.getByTestId('assistant-nav-activity'))
      .toHaveAttribute('aria-current', 'page')
    await expect
      .element(page.getByTestId('assistant-nav-conversations'))
      .not.toHaveAttribute('aria-current')
    await expect
      .element(page.getByTestId('assistant-nav-activity'))
      .toHaveAttribute('href', '/assistant/activity')
  })

  it('says when the part is off', async () => {
    render(PageHeader, { props: { title: 'Email', status: { label: 'Not active', on: false } } })
    await expect.element(page.getByTestId('module-status')).toHaveTextContent('Not active')
  })

  it('puts the mark and the title in the one title slot: an 80px row (24px above the 32px mark, as on its left), the mark first, centred', async () => {
    const actions = createRawSnippet(() => ({ render: () => '<button type="button">Start a call</button>' }))
    render(PageHeader, { props: { title: 'Calls', part: 'calls', description: 'Who called.', actions } })
    await expect.element(page.getByTestId('page-mark')).toBeInTheDocument()
    await applyTailwind()
    const row = page.getByTestId('page-header').element().firstElementChild as HTMLElement
    expect(row.hasAttribute('data-page-head')).toBe(true)
    const rowBox = row.getBoundingClientRect()
    expect(rowBox.height).toBe(80)
    const mark = page.getByTestId('page-mark').element().getBoundingClientRect()
    expect(mark.left - rowBox.left).toBe(0)
    expect(mark.top - rowBox.top).toBe(24)
    // The actions share the row; the description follows below it.
    expect(row.contains(page.getByRole('button', { name: 'Start a call' }).element())).toBe(true)
    expect(page.getByTestId('page-description').element().getBoundingClientRect().top).toBeGreaterThanOrEqual(rowBox.bottom)
  })

  it('greys the mark of a switched-off part (muted)', async () => {
    render(PageHeader, { props: { title: 'Calls', part: 'calls', muted: true } })
    await expect.element(page.getByTestId('page-mark')).toHaveClass(/mark-grey/)
  })

  it('omits the optional parts', async () => {
    render(PageHeader, { props: { title: 'Brand' } })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Brand' })).toBeVisible()
    await expect.element(page.getByTestId('page-description')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('module-status')).not.toBeInTheDocument()
    await expect.element(page.getByRole('navigation')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('page-mark')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('page-info')).not.toBeInTheDocument()
  })

  it('shows no "?" help button, even when a module still passes info (owner 2026-12-22)', async () => {
    const info = createRawSnippet(() => ({ render: () => '<p>Domains, mailboxes and senders live under Setup.</p>' }))
    render(PageHeader, { props: { title: 'Email', info, infoLabel: 'About Email' } })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Email' })).toBeVisible()
    await expect.element(page.getByRole('button')).not.toBeInTheDocument()
    await expect.element(page.getByText('Domains, mailboxes and senders')).not.toBeInTheDocument()
  })

  it('puts the lead switch in the title row, right after the title', async () => {
    const lead = createRawSnippet(() => ({ render: () => '<button type="button">Studio</button>' }))
    render(PageHeader, { props: { title: 'Email', lead } })
    await expect.element(page.getByRole('button', { name: 'Studio' })).toBeVisible()
    const row = page.getByTestId('page-header').element().firstElementChild as HTMLElement
    expect(row.contains(page.getByTestId('page-lead').element())).toBe(true)
  })

  it("shows the area's part mark in its website colour next to the title", async () => {
    render(PageHeader, { props: { title: 'Website', part: 'website' } })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Website' })).toBeVisible()
    await expect.element(page.getByTestId('page-mark')).toHaveClass(/\bmark-blue\b/)
  })
})
