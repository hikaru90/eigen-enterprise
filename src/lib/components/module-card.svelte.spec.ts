import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import ModuleCard from './module-card.svelte'

const module = {
  id: 'website',
  name: 'Website',
  description: 'The company site.',
  active: true,
  resultsTitle: 'Pages',
  results: [],
  counts: [
    { label: 'Published', value: 2 },
    { label: 'Drafts', value: 1 },
  ],
  note: null,
  unavailable: false,
}

describe('module-card.svelte', () => {
  it('links to the module page and shows its counts', async () => {
    render(ModuleCard, { module, href: '/m/website' })
    await expect.element(page.getByRole('link')).toHaveAttribute('href', '/m/website')
    await expect.element(page.getByText('Website')).toBeInTheDocument()
    await expect.element(page.getByTestId('module-card-count-Published')).toHaveTextContent('2')
    await expect.element(page.getByTestId('module-card-count-Drafts')).toHaveTextContent('1')
  })

  it('shows the note when there are no counts', async () => {
    render(ModuleCard, { module: { ...module, counts: [], note: 'Only the owner can see these results.' }, href: '/m/website' })
    await expect.element(page.getByText('Only the owner can see these results.')).toBeInTheDocument()
  })

  it("wears the part's website colour on its mark, on a neutral stage", async () => {
    render(ModuleCard, { module, href: '/m/website' })
    await expect.element(page.getByTestId('module-card')).toHaveClass(/\bstage-ink\b/)
    await expect.element(page.getByTestId('module-card-mark')).toHaveClass(/\bmark-blue\b/)
  })

  it('gives a part without a colour a neutral mark', async () => {
    render(ModuleCard, { module: { ...module, id: 'some-new-module', name: 'New' }, href: null })
    await expect.element(page.getByTestId('module-card')).toHaveClass(/\bstage-white\b/)
    await expect.element(page.getByTestId('module-card-mark')).toHaveClass(/\bmark-ink\b/)
  })

  it('is no link when the person cannot open the module page (no 403 behind a card)', async () => {
    render(ModuleCard, { module, href: null })
    await expect.element(page.getByTestId('module-card')).toBeInTheDocument()
    await expect.element(page.getByRole('link')).not.toBeInTheDocument()
    await expect.element(page.getByText('Website')).toBeInTheDocument()
  })

  it('shows on/off as a real switch, not a pill (Contribute aa81ca5c): read-only for who cannot switch plugins', async () => {
    render(ModuleCard, { module, href: '/m/website' })
    const sw = page.getByRole('switch', { name: 'Website on' })
    await expect.element(sw).toHaveAttribute('aria-checked', 'true')
    await expect.element(sw).toBeDisabled()
    await expect.element(page.getByTestId('module-card-switch-form')).not.toBeInTheDocument()
  })

  it('switching off asks first, then sends the Settings → Plugins switch-off; cancel keeps it on', async () => {
    render(ModuleCard, { module, href: '/m/website', canSwitch: true })
    const sw = page.getByRole('switch', { name: 'Website on' })
    await expect.element(sw).toBeEnabled()
    await sw.click()
    const confirm = page.getByTestId('module-card-confirm')
    await expect.element(confirm).toHaveTextContent('Switch off Website?')
    await expect.element(page.getByTestId('module-card-switch-form')).toHaveAttribute('action', '/settings/modules?/deactivate')
    await expect.element(confirm.getByRole('button', { name: 'Switch off' })).toHaveAttribute('type', 'submit')
    await expect.element(sw).toHaveAttribute('aria-checked', 'true')
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(confirm).not.toBeInTheDocument()
  })

  it('the switch works from the keyboard', async () => {
    render(ModuleCard, { module, href: '/m/website', canSwitch: true })
    const sw = page.getByRole('switch', { name: 'Website on' })
    ;(sw.element() as HTMLElement).focus()
    await userEvent.keyboard(' ')
    await expect.element(page.getByTestId('module-card-confirm')).toBeInTheDocument()
  })

  // Wish 08491748: the tile switch reads at a glance — on is green, off is coral.
  it('the switch is green when on and coral when off', async () => {
    render(ModuleCard, { module, href: '/m/website', canSwitch: true })
    const on = page.getByRole('switch', { name: 'Website on' })
    await expect.element(on).toHaveClass(/data-checked:bg-\(--tone-green\)/)
    await expect.element(on).toHaveClass(/data-unchecked:bg-\(--tone-coral\)/)
    await expect.element(on).not.toHaveClass(/data-checked:bg-primary/)
  })

  // Wish ab07738a: a module whose required part this server does not run cannot be switched on —
  // the card says so instead of a switch that answers with an unknown module id.
  it('a module that cannot run on this server shows why and offers no switch-on', async () => {
    render(ModuleCard, {
      module: { ...module, id: 'recap', name: 'Recap', active: false, unavailable: true },
      href: null,
      canSwitch: true,
    })
    await expect.element(page.getByRole('switch', { name: 'Recap off' })).toBeDisabled()
    await expect.element(page.getByTestId('module-card-switch-form')).not.toBeInTheDocument()
    await expect
      .element(page.getByTestId('module-card-unavailable'))
      .toHaveTextContent('Not available on this server: it needs a part this server does not run.')
  })
})
