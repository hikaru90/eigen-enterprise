import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'

vi.mock('$app/paths', () => ({ base: '', resolve: (path: string) => path }))

import ErrorPanel from './error-panel.svelte'

describe('error-panel.svelte', () => {
  it('an unexpected error offers "Copy agent instructions" with the server report', async () => {
    const writeText = vi.fn(async () => {})
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard)
    render(ErrorPanel, {
      status: 500,
      message: 'Something went wrong.',
      signedIn: true,
      agent: { attempted: 'GET /drive (route /(nucleus)/drive)', cause: 'boom', nextSteps: ['Read the journal.'] },
    })
    await page.getByRole('button', { name: 'Copy agent instructions' }).click()
    const text = writeText.mock.calls[0]![0] as string
    expect(text).toContain('Attempted: GET /drive (route /(nucleus)/drive)')
    expect(text).toContain('Cause: boom')
    vi.restoreAllMocks()
  })

  it('a 403 is a human "no access" page with the way back — never "Something went wrong / Forbidden"', async () => {
    render(ErrorPanel, { status: 403, message: 'Forbidden', signedIn: true })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent("You don't have access to this page")
    await expect.element(page.getByText('Ask an owner or an admin if you need it.')).toBeInTheDocument()
    await expect.element(page.getByTestId('error-back')).toHaveAttribute('href', '/')
    await expect.element(page.getByText('Something went wrong')).not.toBeInTheDocument()
    await expect.element(page.getByText('Forbidden')).not.toBeInTheDocument()
    await expect.element(page.getByText('Error 403')).not.toBeInTheDocument()
  })

  it('a signed-out 403 offers Sign in', async () => {
    render(ErrorPanel, { status: 403, message: 'Forbidden', signedIn: false })
    await expect.element(page.getByTestId('error-back')).toHaveAttribute('href', '/login')
  })

  it('a 404 still says the page was not found', async () => {
    render(ErrorPanel, { status: 404, message: 'Not Found', signedIn: true })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Page not found')
  })

  it('other errors keep the status and the message', async () => {
    render(ErrorPanel, { status: 500, message: 'The database is down.', signedIn: true })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Something went wrong')
    await expect.element(page.getByText('Error 500')).toBeInTheDocument()
    await expect.element(page.getByText('The database is down.')).toBeInTheDocument()
  })
})
