import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import MembersPage from './+page.svelte'

const URL = 'https://k.test/invite?token=abcdefghijklmnopqrstuvwx'
const props = () =>
  ({
    data: { members: [], invites: [], groups: [], openJoin: false, privacy: { on: false, shownPeople: [] }, me: { id: 'me', role: 'owner' }, companyName: 'Kindred' },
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
    coworkers: false, backups: false, crm: false, seo: false, ledger: false, nextPerson: { seatCents: 3000, needsUpgrade: true }, ...over,
  })
  const withPlan = (role: 'owner' | 'admin', p: unknown) =>
    ({ data: { members: [], invites: [], groups: [], openJoin: false, privacy: { on: false, shownPeople: [] }, me: { id: 'me', role }, companyName: 'Kindred', plan: p }, form: null, params: {} }) as never

  it('full: the owner sees what is used and has to tick the price', async () => {
    render(MembersPage, withPlan('owner', plan()))
    await expect.element(page.getByTestId('plan-people')).toHaveTextContent('2 of 2')
    await expect.element(page.getByTestId('plan-storage')).toHaveTextContent('1 GB of 5 GB')
    await expect.element(page.getByTestId('plan-memories')).toHaveTextContent('isn’t learning')
    await expect.element(page.getByTestId('plan-upgrade')).toHaveTextContent('30')
    await expect.element(page.getByTestId('plan-crm')).toHaveTextContent('from the 3rd person')
    await expect.element(page.getByTestId('plan-seo')).toHaveTextContent('from the 3rd person')
    await expect.element(page.getByTestId('plan-billing')).toBeInTheDocument()
    await expect.element(page.getByTestId('plan-accept')).toBeRequired()
    // The kit's checkbox posts through its form input: nothing until ticked, then the price said yes to.
    const form = page.getByTestId('members-invite').element().querySelector('form')!
    expect(new FormData(form).get('acceptSeatCents')).toBeNull()
    expect(form.checkValidity()).toBe(false)
    await page.getByTestId('plan-accept').click()
    expect(new FormData(form).get('acceptSeatCents')).toBe('3000')
    // The form is cleared after an invite: the next one asks for the yes again.
    form.reset()
    await expect.element(page.getByTestId('plan-accept')).not.toBeChecked()
    expect(new FormData(form).get('acceptSeatCents')).toBeNull()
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

describe('Settings → Members: privacy mode (read-only)', () => {
  const withPrivacy = (privacy: unknown) =>
    ({ data: { members: [], invites: [], groups: [], openJoin: false, privacy, me: { id: 'me', role: 'owner' }, companyName: 'Kindred' }, form: null, params: {} }) as never

  it('off: no line at all', async () => {
    render(MembersPage, withPrivacy({ on: false, shownPeople: [] }))
    await expect.element(page.getByTestId('members-privacy-mode')).not.toBeInTheDocument()
  })

  it('on: says so, names who stays shown, and offers no toggle', async () => {
    render(MembersPage, withPrivacy({ on: true, shownPeople: [{ id: 'm', name: 'Mia', email: 'mia@n.test' }] }))
    await expect.element(page.getByTestId('members-privacy-mode')).toHaveTextContent('Privacy mode')
    await expect.element(page.getByTestId('members-privacy-shown')).toHaveTextContent('Shown: Mia (mia@n.test)')
    await expect.element(page.getByTestId('members-privacy-mode').getByRole('button')).not.toBeInTheDocument()
  })

  it('on with nobody shown: says only co-workers stay', async () => {
    render(MembersPage, withPrivacy({ on: true, shownPeople: [] }))
    await expect.element(page.getByTestId('members-privacy-shown')).toHaveTextContent('Shown: nobody')
  })
})

describe('Settings → Members: who is in a group', () => {
  const people = [
    { id: 'a', name: 'Ada', email: 'ada@k.test', role: 'member', kind: 'human', image: null },
    { id: 'b', name: 'Ben', email: 'ben@k.test', role: 'member', kind: 'human', image: null },
  ]
  const withGroups = () =>
    ({ data: { members: people, invites: [], groups: [{ id: 'g', name: 'Sales', description: '', memberIds: ['b'] }], openJoin: false, privacy: { on: false, shownPeople: [] }, me: { id: 'me', role: 'owner' }, companyName: 'Kindred' }, form: null, params: {} }) as never

  it('a new group posts the ticked people, and the ticks go when the form is cleared', async () => {
    render(MembersPage, withGroups())
    const create = page.getByTestId('group-create')
    const form = create.element() as HTMLFormElement
    await create.getByRole('checkbox', { name: 'Ada' }).click()
    await create.getByRole('checkbox', { name: 'Ben' }).click()
    expect(new FormData(form).getAll('memberIds')).toEqual(['a', 'b'])
    form.reset()
    await expect.element(create.getByRole('checkbox', { name: 'Ada' })).not.toBeChecked()
    await expect.element(create.getByRole('checkbox', { name: 'Ben' })).not.toBeChecked()
    expect(new FormData(form).getAll('memberIds')).toEqual([])
  })

  it('an existing group shows and posts who is in it', async () => {
    render(MembersPage, withGroups())
    await page.getByTestId('group-name').click()
    const row = page.getByTestId('group-row')
    await expect.element(row.getByRole('checkbox', { name: 'Ben' })).toBeChecked()
    await expect.element(row.getByRole('checkbox', { name: 'Ada' })).not.toBeChecked()
    await row.getByText('Ada', { exact: true }).click()
    const form = row.element().querySelector<HTMLFormElement>('form[action="?/updateGroup"]')!
    expect(new FormData(form).getAll('memberIds')).toEqual(['a', 'b'])
  })
})
