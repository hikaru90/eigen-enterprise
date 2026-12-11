import type { SocialPost } from '../../../social/types'
import type { SocialApi } from './social-api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { renderGraphicPng } from './social-export'
import SocialLibrary from './social-library.svelte'

describe('brand social: library', () => {
  const mounted: Array<() => void> = []
  afterEach(() => {
    for (const unmount of mounted.reverse()) unmount()
    mounted.length = 0
  })

  const style = { name: 'Blueprint', cssVars: { '--primary': 'rgb(255, 0, 0)' }, darkCssVars: null }

  function post(over: Partial<SocialPost> = {}): SocialPost {
    return {
      id: crypto.randomUUID(),
      title: 'Launch teaser',
      source: 'graphic',
      format: 'portrait',
      graphic: { headline: 'Something new', body: 'Next week.', cta: 'Stay tuned', mode: 'light' },
      networks: ['instagram', 'linkedin'],
      captions: { instagram: 'Soon on the feed' },
      status: 'draft',
      plannedFor: null,
      media: [],
      createdBy: 'orchestrator',
      createdByKind: 'agent',
      createdAt: '2026-11-18T10:00:00.000Z',
      updatedAt: '2026-11-18T10:00:00.000Z',
      ...over,
    }
  }

  function fakeApi(over: Partial<SocialApi> = {}): SocialApi {
    return {
      createGraphic: vi.fn(async (input) => post({ title: input.title, id: 'new-post' })),
      upload: vi.fn(),
      update: vi.fn(async (id, patch) => post({ id, ...(patch as Partial<SocialPost>) })),
      remove: vi.fn(async () => undefined),
      suggestCaptions: vi.fn(),
      addMedia: vi.fn(),
      replaceMedia: vi.fn(),
      removeMedia: vi.fn(),
      reorderMedia: vi.fn(),
      ...over,
    } as SocialApi
  }

  function setup(props: Partial<Parameters<typeof render<typeof SocialLibrary>>[1]> = {}) {
    const r = render(SocialLibrary, {
      posts: [],
      style,
      activeLocales: [],
      assistantOn: true,
      api: fakeApi(),
      ...props,
    } as never)
    mounted.push(r.unmount)
    return r
  }

  it('empty: offers the assistant (a prefilled draft), a new graphic and an upload; says posting is not connected', async () => {
    setup()
    await expect.element(page.getByTestId('social-empty')).toBeVisible()
    const assistant = page.getByRole('link', { name: 'Create with assistant' })
    await expect.element(assistant).toHaveAttribute('href', expect.stringContaining('?prefill=Create%20a%20social%20media%20post'))
    await expect.element(page.getByRole('button', { name: 'New graphic' })).toBeEnabled()
    await expect.element(page.getByRole('button', { name: 'Upload a post' })).toBeVisible()
    await expect.element(page.getByTestId('social-not-connected')).toHaveTextContent('Posting to the networks isn’t connected yet.')
  })

  it('without the assistant there is no assistant button; without a style no new graphic', async () => {
    setup({ assistantOn: false, style: null })
    expect(document.querySelector('[data-testid="social-assistant"]')).toBeNull()
    await expect.element(page.getByRole('button', { name: 'New graphic' })).toBeDisabled()
    await expect.element(page.getByText('Graphics are drawn from your active style.')).toBeVisible()
  })

  it('lists posts with status and networks, filters by status, and draws graphics in the style', async () => {
    setup({
      posts: [
        post({ title: 'Teaser', status: 'draft' }),
        post({ title: 'Team day', source: 'upload', format: null, graphic: null, status: 'ready', networks: ['facebook'], media: [] }),
      ],
    })
    await expect.element(page.getByTestId('social-card').first()).toBeVisible()
    expect(document.querySelectorAll('[data-testid="social-card"]')).toHaveLength(2)
    const thumb = document.querySelector('[data-testid="social-thumb"]') as HTMLElement
    expect(thumb.style.aspectRatio).toBe('1080 / 1350')
    expect(getComputedStyle(thumb).getPropertyValue('--primary').trim()).toBe('rgb(255, 0, 0)')
    await page.getByRole('button', { name: 'Ready · 1' }).click()
    await expect.poll(() => document.querySelectorAll('[data-testid="social-card"]').length).toBe(1)
    await expect.element(page.getByTestId('social-card')).toHaveTextContent('Team day')
    await expect.element(page.getByTestId('social-card')).toHaveTextContent('Facebook')
  })

  it('a video post shows its first frame with a play badge in the small view', async () => {
    setup({
      posts: [
        post({ title: 'Clip', source: 'upload', format: null, graphic: null, media: [{ id: 'v1', postId: 'x', position: 0, name: 'clip.mp4', mime: 'video/mp4', size: 3, sha256: 'd'.repeat(64) }] }),
      ],
    })
    await expect.element(page.getByTestId('social-video-thumb')).toBeVisible()
    const video = document.querySelector('[data-testid="social-video-thumb"] video') as HTMLVideoElement
    expect(video.getAttribute('src')).toMatch(/v1.*#t=0\.1$/)
    expect(video.getAttribute('preload')).toBe('metadata')
    expect(video.muted).toBe(true)
    expect(document.querySelector('[data-testid="social-video-thumb"] svg')).not.toBeNull()
  })

  it('opens a post: edits caption and status, saves through the api', async () => {
    const p = post()
    const api = fakeApi()
    setup({ posts: [p], api })
    await page.getByTestId('social-card').click()
    await expect.element(page.getByTestId('social-editor')).toBeVisible()
    await expect.element(page.getByLabelText('Instagram', { exact: true })).toHaveValue('Soon on the feed')
    await page.getByLabelText('LinkedIn', { exact: true }).fill('A word for LinkedIn')
    await page.getByRole('button', { name: 'Ready', exact: true }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Saved')
    expect(api.update).toHaveBeenCalledWith(p.id, {
      title: 'Launch teaser',
      networks: ['instagram', 'linkedin'],
      captions: { instagram: 'Soon on the feed', linkedin: 'A word for LinkedIn' },
      status: 'ready',
      plannedFor: null,
      format: 'portrait',
      graphic: p.graphic,
    })
  })

  it('sorts by planned day after a save: undated last (owner wish 3b58af09)', async () => {
    const a = post({ id: 'a', title: 'Alpha', plannedFor: '2027-01-10' })
    const b = post({ id: 'b', title: 'Bravo', plannedFor: null })
    const api = fakeApi({ update: vi.fn(async (id, patch) => post({ ...b, id, ...(patch as Partial<SocialPost>) })) })
    setup({ posts: [a, b], api, selected: 'b' })
    await page.getByLabelText('Planned for').fill('2027-01-05')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Saved')
    const titles = [...document.querySelectorAll('[data-testid="social-posts"] > li')].map((li) => li.textContent ?? '')
    expect(titles[0]).toContain('Bravo')
    expect(titles[1]).toContain('Alpha')
  })

  it('edits an uploaded post’s files: add, move, replace, remove (owner wish 61a2ab4a)', async () => {
    const media = (id: string, name: string, position: number) => ({ id, postId: 'u', position, name, mime: 'image/jpeg', size: 3, sha256: 'a'.repeat(64) })
    const up = post({ id: 'u', source: 'upload', format: null, graphic: null, media: [media('m1', 'one.jpg', 0), media('m2', 'two.jpg', 1)] })
    const api = fakeApi({
      reorderMedia: vi.fn(async () => ({ ...up, media: [media('m2', 'two.jpg', 0), media('m1', 'one.jpg', 1)] })),
      removeMedia: vi.fn(async () => ({ ...up, media: [media('m2', 'two.jpg', 0)] })),
    })
    setup({ posts: [up], api, selected: 'u' })
    const files = page.getByTestId('social-files')
    await expect.element(files.getByRole('listitem').first()).toHaveTextContent('one.jpg')
    await expect.element(files.getByRole('button', { name: 'Add files' })).toBeVisible()
    await files.getByRole('listitem').first().getByRole('button', { name: 'Move later' }).click()
    expect(api.reorderMedia).toHaveBeenCalledWith('u', ['m2', 'm1'])
    await expect.element(files.getByRole('listitem').first()).toHaveTextContent('two.jpg')
    await files.getByRole('listitem').nth(1).getByRole('button', { name: 'Remove' }).click()
    expect(api.removeMedia).toHaveBeenCalledWith('u', 'm1')
    await expect.element(files.getByRole('listitem').first()).toHaveTextContent('two.jpg')
    // The last file can only be replaced, not removed.
    expect(document.querySelectorAll('[data-testid="social-files"] li button')).toHaveLength(1)
    await expect.element(files.getByRole('button', { name: 'Replace' })).toBeVisible()
  })

  it('suggest captions: three variants per network, one click puts it in the caption', async () => {
    const p = post()
    const api = fakeApi({
      suggestCaptions: vi.fn(async () => ({
        postId: p.id,
        locale: 'en',
        voice: true,
        captions: { instagram: ['IG one', 'IG two', 'IG three'], linkedin: ['LI one', 'LI two', 'LI three'] },
      })),
    })
    setup({ posts: [p], api, selected: p.id })
    await page.getByLabelText('What should the captions say?').fill('mention Friday')
    await page.getByRole('button', { name: 'Suggest captions' }).click()
    await expect.element(page.getByTestId('caption-suggestions')).toBeVisible()
    expect(api.suggestCaptions).toHaveBeenCalledWith(p.id, { networks: ['instagram', 'linkedin'], brief: 'mention Friday' })
    expect(document.querySelectorAll('[data-testid="caption-suggestions"] li')).toHaveLength(6)
    await page.getByRole('listitem').filter({ hasText: 'LI two' }).getByRole('button', { name: 'Use' }).click()
    await expect.element(page.getByLabelText('LinkedIn', { exact: true })).toHaveValue('LI two')
  })

  it('suggest captions without an AI provider shows the server’s plain sentence', async () => {
    const p = post()
    const api = fakeApi({
      suggestCaptions: vi.fn(async () => {
        throw new Error('The company has no AI provider set up yet, so captions can’t be suggested.')
      }),
    })
    setup({ posts: [p], api, selected: p.id })
    await page.getByRole('button', { name: 'Suggest captions' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('no AI provider set up yet')
  })

  it('an uploaded carousel pages through its images; clicking an image never downloads, the Download button does', async () => {
    const p = post({
      source: 'upload',
      format: null,
      graphic: null,
      media: [
        { id: 'm1', postId: 'x', position: 0, name: 'one.png', mime: 'image/png', size: 3, sha256: 'a'.repeat(64) },
        { id: 'm2', postId: 'x', position: 1, name: 'two.png', mime: 'image/png', size: 3, sha256: 'b'.repeat(64) },
      ],
    })
    setup({ posts: [p], selected: p.id })
    const slide = page.getByTestId('social-slide')
    await expect.element(slide).toHaveAttribute('src', '/api/brand/social/media/m1')
    expect(slide.element().closest('a')).toBeNull()
    await expect.element(page.getByTestId('social-slide-count')).toHaveTextContent('1 / 2')
    await expect.element(page.getByRole('button', { name: 'Previous slide', exact: true })).toBeDisabled()
    await slide.click()
    await expect.element(slide).toHaveAttribute('src', '/api/brand/social/media/m2')
    await expect.element(page.getByTestId('social-slide-count')).toHaveTextContent('2 / 2')
    await expect.element(page.getByRole('link', { name: 'Download two.png' })).toHaveAttribute('href', '/api/brand/social/media/m2?download=1')
    await page.getByRole('button', { name: 'Previous slide', exact: true }).click()
    await expect.element(slide).toHaveAttribute('src', '/api/brand/social/media/m1')
    await page.getByRole('button', { name: 'Slide 2' }).click()
    await expect.element(slide).toHaveAttribute('src', '/api/brand/social/media/m2')
    expect(document.querySelectorAll('a[download]')).toHaveLength(1)
  })

  it('a PDF post shows its pages as the carousel and downloads the PDF', async () => {
    const p = post({
      source: 'upload',
      format: null,
      graphic: null,
      media: [{ id: 'd1', postId: 'x', position: 0, name: 'deck.pdf', mime: 'application/pdf', size: 3, sha256: 'c'.repeat(64) }],
    })
    const pdfPages = vi.fn(async () => ['data:image/png;base64,AAA1', 'data:image/png;base64,AAA2', 'data:image/png;base64,AAA3'])
    setup({ posts: [p], selected: p.id, pdfPages })
    const slide = page.getByTestId('social-slide')
    await expect.element(slide).toHaveAttribute('src', 'data:image/png;base64,AAA1')
    expect(pdfPages).toHaveBeenCalledWith('/api/brand/social/media/d1')
    await expect.element(page.getByTestId('social-slide-count')).toHaveTextContent('1 / 3')
    await page.getByRole('button', { name: 'Next slide', exact: true }).click()
    await expect.element(slide).toHaveAttribute('src', 'data:image/png;base64,AAA2')
    await expect.element(page.getByRole('link', { name: 'Download deck.pdf' })).toHaveAttribute('href', '/api/brand/social/media/d1?download=1')
  })

  it("a PDF post's tile in the small view shows the PDF's first page", async () => {
    const p = post({
      source: 'upload',
      format: null,
      graphic: null,
      media: [{ id: 'd1', postId: 'x', position: 0, name: 'deck.pdf', mime: 'application/pdf', size: 3, sha256: 'c'.repeat(64) }],
    })
    const pdfThumb = vi.fn(async () => 'data:image/png;base64,PAGE1')
    setup({ posts: [p], pdfThumb })
    await expect.element(page.getByTestId('social-pdf-thumb')).toHaveAttribute('src', 'data:image/png;base64,PAGE1')
    expect(pdfThumb).toHaveBeenCalledWith('/api/brand/social/media/d1')
  })

  it('new graphic creates a draft and opens it', async () => {
    const api = fakeApi()
    setup({ api })
    await page.getByRole('button', { name: 'New graphic' }).click()
    await expect.element(page.getByTestId('social-editor')).toBeVisible()
    expect(api.createGraphic).toHaveBeenCalledWith(expect.objectContaining({ format: 'square', networks: ['instagram', 'linkedin'] }))
  })

  it('the graphic exports as a PNG at the post’s real size', async () => {
    const p = post({ format: 'square' })
    setup({ posts: [p], selected: p.id })
    await expect.element(page.getByTestId('social-graphic')).toBeVisible()
    const root = (document.querySelector('[data-testid="social-graphic"]') as HTMLElement).parentElement as HTMLElement
    const blob = await renderGraphicPng(root, { width: 1080, height: 1080 })
    expect(blob.type).toBe('image/png')
    const bitmap = await createImageBitmap(blob)
    expect([bitmap.width, bitmap.height]).toEqual([1080, 1080])
  })
})
