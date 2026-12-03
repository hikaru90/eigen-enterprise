import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { setLocale } from '$lib/paraglide/runtime'

vi.mock('$app/paths', () => ({ base: '', resolve: (path: string) => path }))
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }))

import AuthCodeStep from '$lib/components/auth-code-step.svelte'
import ErrorPanel from '$lib/components/error-panel.svelte'

// Wish 42cd9784: the converted surfaces render in the person's language.
describe('translated surfaces render in German', () => {
  afterEach(() => setLocale('en', { reload: false }))

  it('the error page speaks German when the locale is de', async () => {
    setLocale('de', { reload: false })
    render(ErrorPanel, { status: 403, message: 'Forbidden', signedIn: true })
    await expect
      .element(page.getByRole('heading', { level: 1 }))
      .toHaveTextContent('Du hast keinen Zugriff auf diese Seite')
    await expect.element(page.getByText('Frag einen Inhaber oder Admin, wenn du sie brauchst.')).toBeInTheDocument()
    await expect.element(page.getByTestId('error-back')).toHaveTextContent('Zurück zum Dashboard')
  })

  it('the same page stays English in the base locale', async () => {
    render(ErrorPanel, { status: 403, message: 'Forbidden', signedIn: true })
    await expect
      .element(page.getByRole('heading', { level: 1 }))
      .toHaveTextContent("You don't have access to this page")
  })

  it('the sign-in code step speaks German when the locale is de', async () => {
    setLocale('de', { reload: false })
    render(AuthCodeStep, { email: 'ana@example.com' })
    await expect.element(page.getByRole('button', { name: 'Weiter' })).toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Neuen Code senden' })).toBeInTheDocument()
  })
})
