import { createRawSnippet } from 'svelte'
import { afterEach, describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import { buildShellNav } from '$lib/shell/nav'
import { THEME_STORAGE_KEY, setThemePreference, startThemeSync } from '$lib/theme/theme'
import '../../routes/layout.css'
import AppShell from './app-shell.svelte'

/**
 * Wish b8ee8878: the Light / Dark switch must change the whole app — the
 * sidebar and top bar were always black and the page always light. Here the
 * real shell under the real stylesheet: the frame and the page panel take
 * different colours in light and dark, and the dark chrome is near-black.
 */

const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Capabilities
const nav = buildShellNav(
  [{ id: 'website', name: 'Website' }],
  new Map([['website', true]]),
  capabilities,
)
const children = createRawSnippet(() => ({
  render: () => '<p data-testid="page-body">Page body</p>',
}))

function renderShell() {
  return render(AppShell, {
    shell: {
      companyName: 'Kindred Digital Labs',
      companyLogo: null,
      capabilities,
      nav,
      assistant: false,
    },
    pathname: '/m/website',
    user: { name: 'Alex', email: 'alex@k.test' },
    presence: null,
    children,
  })
}

const testId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const bg = (el: Element) => getComputedStyle(el).backgroundColor
const colours = () => ({
  sidebar: getComputedStyle(testId('shell-sidebar')).getPropertyValue('--sidebar').trim(),
  sidebarText: getComputedStyle(testId('shell-sidebar')).color,
  topbarText: getComputedStyle(testId('shell-topbar')).color,
  frame: getComputedStyle(testId('app-shell')).backgroundImage + bg(testId('app-shell')),
  panel: getComputedStyle(testId('page-body')).getPropertyValue('--background').trim(),
})

let stop: (() => void) | null = null
afterEach(() => {
  stop?.()
  stop = null
  localStorage.removeItem(THEME_STORAGE_KEY)
  document.documentElement.classList.remove('dark')
})

describe('app shell follows the theme (wish b8ee8878)', () => {
  it('the setting flips <html> between light and dark', () => {
    setThemePreference('dark')
    stop = startThemeSync()
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    setThemePreference('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('sidebar, top bar, frame and page panel all change between light and dark', async () => {
    setThemePreference('light')
    stop = startThemeSync()
    renderShell()
    const light = colours()

    setThemePreference('dark')
    const dark = colours()

    expect(light.sidebar).not.toBe(dark.sidebar)
    expect(light.sidebarText).not.toBe(dark.sidebarText)
    expect(light.topbarText).not.toBe(dark.topbarText)
    expect(light.frame).not.toBe(dark.frame)
    expect(light.panel).not.toBe(dark.panel)
    // The dark chrome is near-black, never pure black; the light chrome is light.
    expect(dark.sidebar).toBe('#101010')
    expect(light.sidebar).toBe('#fafafa')
  })
})
