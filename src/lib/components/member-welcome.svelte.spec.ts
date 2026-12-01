import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import type { InstallGuide } from '$lib/pwa/install-prompt'
import type { PushEnvironment } from '$lib/pwa/push-prompt'
import MemberWelcome from './member-welcome.svelte'

const LINE_WELCOME = 'Welcome to Cerberus Blue.'
const LINE_LIVES_HERE =
  'Your messages, calls, documents, customers and tasks live here — and a company brain that remembers all of it and answers your questions.'

const TEAM = [
  { id: 'o', name: 'Olga Owner', image: null, title: 'CEO' },
  { id: 'p', name: 'Paul Partner', image: '/img/p.png', title: null },
]

function pushEnv(over: Partial<PushEnvironment> = {}): PushEnvironment {
  return {
    serviceWorker: true,
    pushManager: true,
    notification: true,
    permission: 'default',
    subscribed: false,
    standalone: false,
    ...over,
  }
}

type Over = Partial<{
  helloMs: number
  inviterName: string | null
  team: typeof TEAM
  readInstall: () => InstallGuide
  watchInstall: (cb: () => void) => () => void
  readPush: () => Promise<PushEnvironment>
  enablePush: () => Promise<void>
  testPush: () => Promise<unknown>
  finish: () => Promise<'brain' | 'messages'>
  onhandoff: (to: 'brain' | 'messages') => void
}>

function renderWelcome(over: Over = {}) {
  const props = {
    firstName: 'Bea',
    companyName: 'Cerberus Blue',
    inviterName: 'Olga Owner',
    team: TEAM,
    bootMs: 10,
    helloMs: 10,
    readInstall: (): InstallGuide => ({ kind: 'native' }),
    watchInstall: () => () => {},
    readPush: async () => pushEnv(),
    enablePush: vi.fn(async () => {}),
    testPush: vi.fn(async () => ({ sent: 1, failed: 0, removed: 0 })),
    finish: vi.fn(async () => 'brain' as const),
    onhandoff: vi.fn(),
    ...over,
  }
  render(MemberWelcome, props)
  return props
}

async function toTeam(): Promise<void> {
  await expect.element(page.getByText(LINE_WELCOME, { exact: true })).toBeInTheDocument()
  await page.getByTestId('member-welcome-continue').click()
  await expect.element(page.getByText(LINE_LIVES_HERE, { exact: true })).toBeInTheDocument()
  await page.getByTestId('member-welcome-continue').click()
}

async function toReachable(): Promise<void> {
  await toTeam()
  await expect.element(page.getByTestId('member-welcome-team')).toBeInTheDocument()
  await page.getByTestId('member-welcome-continue').click()
  await expect.element(page.getByTestId('member-welcome-reachable')).toBeInTheDocument()
}

describe('member-welcome (the member first-run)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('boots, greets by the known name — never asks it — then the two lines, one at a time', async () => {
    renderWelcome({ helloMs: 60_000 })
    await expect.element(page.getByTestId('boot-orb')).toBeInTheDocument()
    await expect.element(page.getByText('Hello, Bea.')).toBeInTheDocument()
    // A click advances.
    await page.getByText('Hello, Bea.').click()
    await expect.element(page.getByText(LINE_WELCOME, { exact: true })).toBeInTheDocument()
    await expect.element(page.getByRole('textbox')).not.toBeInTheDocument()
    await expect.element(page.getByText(LINE_LIVES_HERE, { exact: true })).not.toBeInTheDocument()
    // Any key advances.
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByText(LINE_LIVES_HERE, { exact: true })).toBeInTheDocument()
  })

  it('opens with THE owner boot: the shared opening (boot-opening.svelte) — the point of light, the orb, then the greeting', async () => {
    renderWelcome({ bootMs: 60_000, helloMs: 60_000 })
    const opening = page.getByTestId('boot-opening')
    await expect.element(opening).toHaveAttribute('data-act', 'boot')
    await expect.element(page.getByTestId('boot-orb')).toBeInTheDocument()
    await opening.getByRole('button').click()
    await expect.element(opening).toHaveAttribute('data-act', 'hello')
    await expect.element(opening.getByText('Hello, Bea.')).toBeInTheDocument()
  })

  it('the team act: who invited them, and the people here with picture, name and position', async () => {
    renderWelcome()
    await toTeam()
    await expect.element(page.getByTestId('member-welcome-inviter')).toHaveTextContent('Olga Owner invited you.')
    await expect.element(page.getByRole('heading', { name: 'Your team' })).toBeInTheDocument()
    const team = page.getByTestId('member-welcome-team')
    await expect.element(team.getByText('Olga Owner')).toBeInTheDocument()
    await expect.element(team.getByText('CEO')).toBeInTheDocument()
    await expect.element(team.getByText('Paul Partner')).toBeInTheDocument()
    await expect.element(team.getByRole('img', { name: 'Paul Partner' })).toBeInTheDocument()
    // No picture: initials on the neutral circle.
    await expect.element(team.getByText('OO', { exact: true })).toBeInTheDocument()
  })

  it('no inviter: the inviter line is dropped, nothing invented', async () => {
    renderWelcome({ inviterName: null })
    await toTeam()
    await expect.element(page.getByRole('heading', { name: 'Your team' })).toBeInTheDocument()
    await expect.element(page.getByTestId('member-welcome-inviter')).not.toBeInTheDocument()
    await expect.element(page.getByText(/invited you/)).not.toBeInTheDocument()
  })

  it('stay reachable: turning notifications on subscribes, sends a test, and shows its done state', async () => {
    const props = renderWelcome()
    await toReachable()
    await expect.element(page.getByText('So nothing slips past you —')).toBeInTheDocument()
    await page.getByRole('button', { name: 'Turn on notifications' }).click()
    await expect.element(page.getByText('Notifications are on — a test is on its way')).toBeInTheDocument()
    expect(props.enablePush).toHaveBeenCalledTimes(1)
    expect(props.testPush).toHaveBeenCalledTimes(1)
  })

  it('stay reachable: the app install shows its done state once the browser reports it', async () => {
    let installed = false
    let notify: () => void = () => {}
    renderWelcome({
      readInstall: () => (installed ? { kind: 'just-installed' } : { kind: 'native' }),
      watchInstall: (cb) => {
        notify = cb
        return () => {}
      },
    })
    await toReachable()
    await expect.element(page.getByRole('button', { name: 'Install the app' })).toBeInTheDocument()
    installed = true
    notify()
    await expect.element(page.getByText('The app is installed')).toBeInTheDocument()
  })

  it('stay reachable: install is hidden when already installed; notifications already on show as done', async () => {
    renderWelcome({
      readInstall: () => ({ kind: 'installed' }),
      readPush: async () => pushEnv({ permission: 'granted', subscribed: true, standalone: true }),
    })
    await toReachable()
    await expect.element(page.getByRole('button', { name: 'Install the app' })).not.toBeInTheDocument()
    await expect.element(page.getByText('Notifications are on', { exact: true })).toBeInTheDocument()
  })

  it('stay reachable: a refused subscribe is said, not swallowed — and Later still goes on', async () => {
    const props = renderWelcome({ enablePush: vi.fn(async () => Promise.reject(new Error('Permission denied by the browser.'))) })
    await toReachable()
    await page.getByRole('button', { name: 'Turn on notifications' }).click()
    await expect.element(page.getByText('Permission denied by the browser.')).toBeInTheDocument()
    await page.getByRole('button', { name: 'Later' }).click()
    await vi.waitFor(() => expect(props.onhandoff).toHaveBeenCalledWith('brain'))
    expect(props.finish).toHaveBeenCalledTimes(1)
  })

  it('nothing to offer (installed, no push here): the reachable act is left out', async () => {
    const props = renderWelcome({
      readInstall: () => ({ kind: 'installed' }),
      readPush: async () => pushEnv({ serviceWorker: false }),
    })
    await toTeam()
    await page.getByTestId('member-welcome-continue').click()
    await vi.waitFor(() => expect(props.onhandoff).toHaveBeenCalledWith('brain'))
  })

  it('Skip (muted, in the corner) ends it at any act — the same as finishing', async () => {
    const props = renderWelcome({ helloMs: 60_000 })
    await expect.element(page.getByText('Hello, Bea.')).toBeInTheDocument()
    await page.getByTestId('member-welcome-skip').click()
    await vi.waitFor(() => expect(props.onhandoff).toHaveBeenCalledWith('brain'))
    expect(props.finish).toHaveBeenCalledTimes(1)
  })

  it('no working provider: the handoff goes to Messages', async () => {
    const props = renderWelcome({ finish: vi.fn(async () => 'messages' as const) })
    await page.getByTestId('member-welcome-skip').click()
    await vi.waitFor(() => expect(props.onhandoff).toHaveBeenCalledWith('messages'))
  })

  it('a failed finish is said, and the handoff does not happen', async () => {
    const props = renderWelcome({ finish: vi.fn(async () => Promise.reject(new Error('Saving failed (HTTP 500).'))) })
    await page.getByTestId('member-welcome-skip').click()
    await expect.element(page.getByText('Saving failed (HTTP 500).')).toBeInTheDocument()
    expect(props.onhandoff).not.toHaveBeenCalled()
  })
})
