<script lang="ts">
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { cn } from '$lib/utils.js'
  import {
    SOCIAL_NETWORK_LABELS,
    SOCIAL_STATUSES,
    compareSocialPosts,
    type SocialPost,
    type SocialPostStatus,
  } from '../../../social/types'
  import { brandShownError } from '../brand-errors'
  import { ASSISTANT_PREFILL, mediaUrl, socialApi, type SocialApi } from './social-api'
  import SocialGraphicView from './social-graphic.svelte'
  import { renderPdfFirstPage, renderPdfPages, type PdfPages, type PdfThumbnail } from './social-pdf'
  import Play from '@lucide/svelte/icons/play'
  import SocialPdfThumb from './social-pdf-thumb.svelte'
  import SocialPostEditor from './social-post-editor.svelte'
  import SocialUploadDialog from './social-upload-dialog.svelte'

  /**
   * Brand › Social: the company's posts collected in its style. Posts are made
   * with the assistant (it drafts branded graphics through the brand.social_*
   * tools), as a new graphic here, or uploaded ready-made. Pick a post to edit
   * it, get caption suggestions in the brand voice, and download its media.
   */
  type Style = {
    name: string
    cssVars: Record<string, string>
    darkCssVars: Record<string, string> | null
  }

  let {
    posts: initialPosts,
    style,
    activeLocales,
    assistantOn,
    selected: initialSelected = null,
    api = socialApi(),
    pdfPages = renderPdfPages,
    pdfThumb = renderPdfFirstPage,
  }: {
    posts: SocialPost[]
    style: Style | null
    activeLocales: string[]
    assistantOn: boolean
    selected?: string | null
    api?: SocialApi
    pdfPages?: PdfPages
    /** Page 1 of a PDF post as its small-view thumbnail (tests pass a fake). */
    pdfThumb?: PdfThumbnail
  } = $props()

  // svelte-ignore state_referenced_locally
  let posts = $state<SocialPost[]>(initialPosts)
  // svelte-ignore state_referenced_locally
  let selectedId = $state<string | null>(
    initialSelected && initialPosts.some((p) => p.id === initialSelected) ? initialSelected : null,
  )
  let filter = $state<SocialPostStatus | 'all'>('all')
  let uploadOpen = $state(false)
  let error = $state<ShownError | null>(null)
  let creating = $state(false)

  const shown = $derived(filter === 'all' ? posts : posts.filter((p) => p.status === filter))
  const selected = $derived(posts.find((p) => p.id === selectedId) ?? null)
  const counts = $derived(
    Object.fromEntries(SOCIAL_STATUSES.map((s) => [s, posts.filter((p) => p.status === s).length])),
  )

  /** Keeps the library in the tools' order: by planned day, undated last (compareSocialPosts). */
  function replace(post: SocialPost) {
    posts = (
      posts.some((p) => p.id === post.id)
        ? posts.map((p) => (p.id === post.id ? post : p))
        : [post, ...posts]
    ).sort(compareSocialPosts)
  }

  async function newGraphic() {
    creating = true
    error = null
    try {
      const post = await api.createGraphic({
        title: m.brand_social_new_post_title(),
        format: 'square',
        graphic: { headline: m.brand_material_default_headline(), body: '', cta: '', mode: 'light' },
        networks: ['instagram', 'linkedin'],
      })
      replace(post)
      selectedId = post.id
      filter = 'all'
    } catch (err) {
      error = brandShownError(err)
    } finally {
      creating = false
    }
  }

  /** A status's name in the current locale (SOCIAL_STATUS_LABELS stays the tools' English). */
  const statusLabel = (s: SocialPostStatus): string =>
    s === 'draft' ? m.brand_social_status_draft() : s === 'ready' ? m.brand_social_status_ready() : m.brand_social_status_posted()

  function day(iso: string) {
    return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  }
</script>

<div class="flex flex-col gap-6">
  <div class="flex flex-wrap items-center gap-2">
    {#if assistantOn}
      <Button
        href={`?prefill=${encodeURIComponent(ASSISTANT_PREFILL)}`}
        data-testid="social-assistant">{m.brand_social_create_with_assistant()}</Button
      >
    {/if}
    <Button variant="outline" onclick={newGraphic} disabled={!style || creating}>{m.brand_social_new_graphic()}</Button
    >
    <Button variant="outline" onclick={() => (uploadOpen = true)}>{m.brand_social_upload_post()}</Button>
    <span class="flex-1"></span>
    <p class="text-xs text-muted-foreground" data-testid="social-not-connected">
      {m.brand_social_not_connected()}
    </p>
  </div>
  {#if !style}
    <p class="text-sm text-muted-foreground">
      {m.brand_social_graphics_need_style_before()} <a class="underline" href={resolve('/brand/style' as '/brand')}
        >{m.brand_social_choose_style()}</a
      > {m.brand_social_to_make_one()}
    </p>
  {/if}
  {#if error}
    <ErrorNotice
      error={error.error}
      agent={error.agent}
      attempted="Creating a social post (Brand › Social)"
    />
  {/if}

  <div class="flex flex-wrap gap-1" role="group" aria-label={m.brand_social_status()}>
    <Button
      size="sm"
      variant={filter === 'all' ? 'secondary' : 'ghost'}
      aria-pressed={filter === 'all'}
      onclick={() => (filter = 'all')}
    >
      {m.brand_social_filter_all({ count: posts.length })}
    </Button>
    {#each SOCIAL_STATUSES as s (s)}
      <Button
        size="sm"
        variant={filter === s ? 'secondary' : 'ghost'}
        aria-pressed={filter === s}
        onclick={() => (filter = s)}
      >
        {m.brand_social_filter_status({ status: statusLabel(s), count: counts[s] })}
      </Button>
    {/each}
  </div>

  {#if posts.length === 0}
    <div
      class="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-6 py-16 text-center"
      data-testid="social-empty"
    >
      <h3 class="text-base font-semibold">{m.brand_social_empty_title()}</h3>
      <p class="max-w-sm text-sm text-muted-foreground">
        {m.brand_social_empty_body()}
      </p>
    </div>
  {:else}
    <div class={cn('grid gap-8', selected && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]')}>
      <ul
        class="grid content-start gap-4 [grid-template-columns:repeat(auto-fill,minmax(11rem,1fr))]"
        aria-label={m.brand_social_posts()}
        data-testid="social-posts"
      >
        {#each shown as post (post.id)}
          <li>
            <button
              type="button"
              class={cn(
                'flex w-full flex-col gap-2 rounded-lg border p-2 text-left transition-colors hover:bg-muted/40',
                post.id === selectedId ? 'border-foreground/60' : 'border-border',
              )}
              aria-pressed={post.id === selectedId}
              data-testid="social-card"
              onclick={() => (selectedId = post.id === selectedId ? null : post.id)}
            >
              <div
                class="flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-muted/40"
              >
                {#if post.source === 'graphic' && post.graphic && post.format && style}
                  <div
                    class={post.format === 'story'
                      ? 'w-1/2'
                      : post.format === 'portrait'
                        ? 'w-4/5'
                        : 'w-full'}
                  >
                    <SocialGraphicView
                      setName={style.name}
                      cssVars={style.cssVars}
                      darkCssVars={style.darkCssVars}
                      format={post.format}
                      graphic={post.graphic}
                      testid="social-thumb"
                    />
                  </div>
                {:else if post.media[0]?.mime.startsWith('video/')}
                  <!-- The video's own first frame as the poster (#t=0.1, metadata only): works for every post, no thumbnail stored. -->
                  <div class="relative size-full" data-testid="social-video-thumb">
                    <video
                      class="pointer-events-none size-full object-cover"
                      src="{mediaUrl(post.media[0].id)}#t=0.1"
                      preload="metadata"
                      muted
                      playsinline
                      aria-label={m.brand_social_video()}
                    ></video>
                    <span
                      class="pointer-events-none absolute inset-0 m-auto flex size-9 items-center justify-center rounded-full bg-black/55 text-white"
                      aria-hidden="true"><Play class="size-4 translate-x-px fill-current" /></span
                    >
                  </div>
                {:else if post.media[0]?.mime === 'application/pdf'}
                  <SocialPdfThumb url={mediaUrl(post.media[0].id)} render={pdfThumb} />
                {:else if post.media[0]}
                  <img class="size-full object-cover" src={mediaUrl(post.media[0].id)} alt="" />
                {:else}
                  <span class="text-xs text-muted-foreground">{m.brand_social_graphic()}</span>
                {/if}
              </div>
              <span class="truncate text-sm font-medium">{post.title}</span>
              <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span class="inline-flex items-center gap-1">
                  <span
                    class={cn(
                      'size-1.5 rounded-full',
                      post.status === 'posted'
                        ? 'bg-foreground/40'
                        : post.status === 'ready'
                          ? 'bg-primary'
                          : 'border border-foreground/40',
                    )}
                    aria-hidden="true"
                  ></span>
                  {statusLabel(post.status)}
                </span>
                {#if post.plannedFor}<span>{day(post.plannedFor)}</span>{/if}
                {#if post.media.length > 1}<span>{m.brand_social_images({ count: post.media.length })}</span>{/if}
              </span>
              <span class="truncate text-xs text-muted-foreground"
                >{post.networks.map((n) => SOCIAL_NETWORK_LABELS[n]).join(' · ')}</span
              >
            </button>
          </li>
        {/each}
      </ul>
      {#if selected}
        {#key selected.id}
          <SocialPostEditor
            post={selected}
            {style}
            {activeLocales}
            {api}
            {pdfPages}
            onSaved={replace}
            onDeleted={(id) => {
              posts = posts.filter((p) => p.id !== id)
              selectedId = null
            }}
          />
        {/key}
      {/if}
    </div>
  {/if}
</div>

<SocialUploadDialog
  bind:open={uploadOpen}
  {api}
  onUploaded={(post) => {
    replace(post)
    selectedId = post.id
    filter = 'all'
  }}
/>
