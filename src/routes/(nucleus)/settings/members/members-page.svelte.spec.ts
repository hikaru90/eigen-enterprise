import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import MembersPage from './+page.svelte'

const URL = 'https://k.test/invite?token=abcdefghijklmnopqrstuvwx'
const props = () =>
  ({
    data: { members: [], invites: [], groups: [], openJoin: false, me: { id: 'me', role: 'owner' }, companyName: 'Kindred' },
    form: { action: 'invite', inviteUrl: URL, inviteEmail: 'bea@k.test', emailed: false },
    params: {},
  }) as never

describe('Settings → Members: copying an invite link', () => {
  afterEach(() => vi.restoreAllMocks())

  it('copies the link and says so', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    render(MembersPage, props())
    await page.getByTestId('invite-link-copy').click()
    await expect.element(page.getByTestId('invite-link-copy')).toHaveTextContent('Copied')
    expect(write).toHaveBeenCalledWith(URL)
    await expect.element(page.getByTestId('invite-link-copy-error')).not.toBeInTheDocument()
  })

  it('a refused copy says why and points to the field, instead of failing silently', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Document is not focused.', 'NotAllowedError'))
    render(MembersPage, props())
    await page.getByTestId('invite-link-copy').click()
    await expect
      .element(page.getByTestId('invite-link-copy-error'))
      .toHaveTextContent('The link could not be copied (Document is not focused.). Select it in the field and copy it.')
    await expect.element(page.getByTestId('invite-link-copy')).toHaveTextContent('Copy link')
  })
})

describe('Settings → Members: the plan', () => {
  const plan = (over = {}) => ({
    limited: true, people: { used: 2, invited: 0, max: 2 }, storageBytes: { used: 1024 ** 3, max: 5 * 1024 ** 3 }, memories: { used: 10_000, max: 10_000 },
    coworkers: false, backups: false, crm: false, nextPerson: { seatCents: 3000, needsUpgrade: true }, ...over,
  })
  const withPlan = (role: 'owner' | 'admin', p: unknown) =>
    ({ data: { members: [], invites: [], groups: [], openJoin: false, me: { id: 'me', role }, companyName: 'Kindred', plan: p }, form: null, params: {} }) as never

  it('full: the owner sees what is used and has to tick the price', async () => {
    render(MembersPage, withPlan('owner', plan()))
    await expect.element(page.getByTestId('plan-people')).toHaveTextContent('2 of 2')
    await expect.element(page.getByTestId('plan-storage')).toHaveTextContent('1 GB of 5 GB')
    await expect.element(page.getByTestId('plan-memories')).toHaveTextContent('isn’t learning')
    await expect.element(page.getByTestId('plan-upgrade')).toHaveTextContent('30')
    await expect.element(page.getByTestId('plan-crm')).toHaveTextContent('from the 3rd person')
    await expect.element(page.getByTestId('plan-billing')).toBeInTheDocument()
    await expect.element(page.getByTestId('plan-accept')).toBeRequired()
    await expect.element(page.getByTestId('plan-accept')).toHaveAttribute('value', '3000')
  })
  it('full: an admin is sent to the owner and gets no form', async () => {
    render(MembersPage, withPlan('admin', plan()))
    await expect.element(page.getByTestId('plan-upgrade')).toHaveTextContent('Only the owner')
    await expect.element(page.getByTestId('plan-billing')).not.toBeInTheDocument()
    await expect.element(page.getByLabelText('Email')).not.toBeInTheDocument()
  })
  it('self-hosted: no plan, nothing about prices', async () => {
    render(MembersPage, withPlan('owner', null))
    await expect.element(page.getByTestId('members-invite')).toBeInTheDocument()
    await expect.element(page.getByTestId('plan-card')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('plan-accept')).not.toBeInTheDocument()
  })
})
