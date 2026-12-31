import type { _WholeSkill } from './+page.server'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { SkillItem } from '$lib/kernel/skill-tools'
import SkillsPage from './+page.svelte'

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => undefined }), applyAction: async () => {} }))
const went = vi.hoisted(() => [] as string[])
vi.mock('$app/navigation', () => ({ goto: async (to: string) => void went.push(to) }))

const skill = (over: Partial<SkillItem> = {}): SkillItem => ({
  id: 's1', name: 'stop-slop', whenToUse: 'For any prose', audience: 'private', enabled: true, review: false, alwaysUse: false, learned: false, coworkersOnly: false, version: 1, writtenBy: 'person', mine: true, author: null, mayChange: true,
  sourceUrl: 'https://github.com/a/stop-slop', license: 'MIT License', updatedAt: '2026-12-30T10:00:00Z', href: '/settings/skills?skill=s1', ...over,
})
const whole = (item: SkillItem, over: Partial<_WholeSkill> = {}): _WholeSkill => ({ versions: [], earlier: null, ...over, item, instructions: '<!-- hidden --> # Cut filler', raw: '<!-- hidden --> # Cut filler', files: [{ path: 'references/phrases.md', text: 'phrases' }] })
const show = (skills: SkillItem[], over: { opened?: _WholeSkill; admin?: boolean; gone?: boolean } = {}) =>
  render(SkillsPage, { data: { skills, admin: false, opened: null, gone: false, ...over }, form: null } as never)

describe('Settings → Skills', () => {
  it('groups them by whom they are for; an unread one has no switch, only the way to its text', async () => {
    show([skill(), skill({ id: 's2', name: 'Mails', audience: 'company', mine: false, mayChange: false }), skill({ id: 's3', name: 'New', enabled: false, review: true })])
    await expect.element(page.getByTestId('skills-group').nth(0)).toHaveTextContent('Yours')
    await expect.element(page.getByTestId('skills-group').nth(1)).toHaveTextContent('For everyone')
    expect(page.getByTestId('skill-switch').elements()).toHaveLength(2)
    await expect.element(page.getByRole('switch', { name: 'Use “Mails”' })).toBeDisabled()
    await expect.element(page.getByTestId('skill-read')).toHaveAttribute('href', '/settings/skills?skill=s3')
  })

  it('an unread one shows all of its text, comments too, and is switched on there', async () => {
    const item = skill({ enabled: false, review: true })
    show([item], { opened: whole(item) })
    await expect.element(page.getByTestId('skill-review-note')).toBeVisible()
    await expect.element(page.getByTestId('skill-text')).toHaveTextContent('<!-- hidden --> # Cut filler')
    await expect.element(page.getByTestId('skill-file')).toHaveTextContent('references/phrases.md')
    await expect.element(page.getByTestId('skill-switch-on')).toBeVisible()
    expect(page.getByTestId('skill-share').elements()).toHaveLength(0)
  })

  it('a member suggests one, an admin gives it to everyone or not', async () => {
    const own = show([skill()], { opened: whole(skill()) })
    await expect.element(page.getByTestId('skill-share')).toHaveTextContent('Suggest for everyone')
    await own.unmount()
    const theirs = skill({ mine: false, author: 'Ada', audience: 'proposed' })
    show([theirs], { opened: whole(theirs), admin: true })
    await expect.element(page.getByTestId('skill-share')).toHaveTextContent('Give to everyone')
    await expect.element(page.getByTestId('skill-give-back')).toBeVisible()
    expect(page.getByTestId('skill-delete').elements()).toHaveLength(0)
  })

  it('closing leads back to the list; editing starts with its words', async () => {
    show([skill()], { opened: whole(skill()) })
    await page.getByTestId('skill-edit').click()
    await expect.element(page.getByLabelText('How to do it')).toHaveValue('<!-- hidden --> # Cut filler')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(page.getByTestId('skill-dialog')).toBeVisible()
    await page.getByTestId('skill-dialog').getByTestId('skill-delete').click()
    await expect.element(page.getByText('Delete “stop-slop”?')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await expect.poll(() => went).toContain('/settings/skills')
  })

  it('what the co-workers learned has its own group: an admin reads it, then switches it on for everyone or off', async () => {
    const learned = skill({ id: 'l1', name: 'Offers', audience: 'company', learned: true, coworkersOnly: true, enabled: false, review: true, writtenBy: 'coworker', mine: false, sourceUrl: null })
    const admin = show([skill(), learned], { opened: whole(learned), admin: true })
    await expect.element(page.getByTestId('skills-group').nth(0)).toHaveTextContent('Learned by the AI co-workers')
    await expect.element(page.getByTestId('skill-review-note')).toHaveTextContent('already work by it')
    await expect.element(page.getByTestId('skill-switch-off')).toBeVisible()
    await expect.element(page.getByTestId('skill-switch-on')).toBeVisible()
    expect(page.getByTestId('skill-unshare').elements()).toHaveLength(0)
    await admin.unmount()
    show([{ ...learned, mayChange: false }])
    await expect.element(page.getByTestId('skill-row')).toHaveTextContent('Only co-workers use it')
    expect(page.getByTestId('skill-read').elements()).toHaveLength(0)
    await expect.element(page.getByTestId('skill-switch')).toBeDisabled()
  })

  it('an earlier version opens from the current one, says what it is, and can be brought back', async () => {
    const item = skill({ version: 2 })
    const old = { version: 1, name: 'slop', whenToUse: 'w', writtenBy: 'link' as const, replacedAt: '2026-12-30T10:00:00Z' }
    const now = show([item], { opened: whole(item, { versions: [old] }) })
    await expect.element(page.getByRole('link', { name: 'Version 1' })).toHaveAttribute('href', '/settings/skills?skill=s1&version=1')
    await now.unmount()
    show([item], { opened: whole(item, { versions: [old], earlier: old }) })
    await expect.element(page.getByTestId('skill-earlier-note')).toBeVisible()
    await expect.element(page.getByTestId('skill-restore')).toBeVisible()
    await expect.element(page.getByTestId('skill-back')).toHaveAttribute('href', '/settings/skills?skill=s1')
    expect(page.getByTestId('skill-edit').elements()).toHaveLength(0)
  })

  it('what was typed is still there after closing the form', async () => {
    show([])
    await expect.element(page.getByTestId('skills-empty')).toBeVisible()
    await page.getByTestId('skill-write').click()
    await page.getByLabelText('Name').fill('LinkedIn')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByTestId('skill-write').click()
    await expect.element(page.getByLabelText('Name')).toHaveValue('LinkedIn')
  })
})
