<script lang="ts">
  import type { PdfPages } from './social-pdf'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { Textarea } from '$lib/components/ui/textarea'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import {
    NETWORK_CAPTION_LIMITS,
    SOCIAL_DOCUMENT_TYPES,
    SOCIAL_FORMATS,
    SOCIAL_IMAGE_TYPES,
    SOCIAL_MAX_IMAGES,
    SOCIAL_VIDEO_TYPES,
    SOCIAL_NETWORK_LABELS,
    SOCIAL_NETWORKS,
    SOCIAL_STATUSES,
    socialFormat,
    type SocialCaptions,
    type SocialFormatId,
    type SocialGraphic,
    type SocialNetwork,
    type SocialPost,
    type SocialPostStatus,
  } from '../../../social/types'
  import { brandShownError } from '../brand-errors'
  import { mediaUrl, type CaptionSuggestions, type SocialApi } from './social-api'
  import { fileStem, renderGraphicPng, saveBlob } from './social-export'
  import SocialGraphicView from './social-graphic.svelte'
  import SocialMediaViewer from './social-media-viewer.svelte'

  /**
   * One social post, editable: its media (the branded graphic drawn in the
   * active style, or the uploaded files), downloads, title, networks, status,
   * planned day and one caption per network — with "Suggest captions" asking
   * the brand voice for three variants per network to pick from. The parent
   * keys this on the post, so the fields start from the post once.
   */
  type Style = {
    name: string
    cssVars: Record<string, string>
    darkCssVars: Record<string, string> | null
  }

  let {
    post,
    style,
    activeLocales,
    api,
    onSaved,
    onDeleted,
    pdfPages,
  }: {
    post: SocialPost
    style: Style | null
    activeLocales: string[]
    api: SocialApi
    onSaved: (post: SocialPost) => void
    onDeleted: (postId: string) => void
    /** Draws a PDF post's pages as slides (the library passes pdf.js; tests a fake). */
    pdfPages: PdfPages
  } = $props()

  // svelte-ignore state_referenced_locally
  let title = $state(post.title)
  // svelte-ignore state_referenced_locally
  let networks = $state<SocialNetwork[]>([...post.networks])
  // svelte-ignore state_referenced_locally
  let captions = $state<SocialCaptions>({ ...post.captions })
  // svelte-ignore state_referenced_locally
  let status = $state<SocialPostStatus>(post.status)
  // svelte-ignore state_referenced_locally
  let plannedFor = $state(post.plannedFor ?? '')
  // svelte-ignore state_referenced_locally
  let format = $state<SocialFormatId>(post.format ?? 'square')
  // svelte-ignore state_referenced_locally
  let graphic = $state<SocialGraphic>(
    post.graphic ? { ...post.graphic } : { headline: '', body: '', cta: '', mode: 'light' },
  )

  let saving = $state(false)
  let saved = $state(false)
  let error = $state<ShownError | null>(null)
  let brief = $state('')
  // svelte-ignore state_referenced_locally
  let locale = $state(activeLocales[0] ?? '')
  let suggesting = $state(false)
  let suggestions = $state<CaptionSuggestions | null>(null)
  let suggestError = $state<ShownError | null>(null)
  let copied = $state<SocialNetwork | null>(null)
  let confirmDelete = $state(false)
  let graphicRoot = $state<HTMLElement | null>(null)

  const isGraphic = $derived(post.source === 'graphic')
  const isVideo = $derived(post.media.some((f) => f.mime.startsWith('video/')))
  const isPdf = $derived(post.media.some((f) => f.mime === 'application/pdf'))
  /** More files fit only on an image post below the carousel limit (a video or PDF post is one file: replace it). */
  const canAdd = $derived(!isVideo && !isPdf && post.media.length < SOCIAL_MAX_IMAGES)
  const accept = [...SOCIAL_IMAGE_TYPES, ...SOCIAL_VIDEO_TYPES, ...SOCIAL_DOCUMENT_TYPES].join(',')

  // Editing an uploaded post's files afterwards (owner wish 61a2ab4a): each change saves at once
  // through brand.social_media_* and hands the updated post up; the text fields stay as typed.
  let mediaBusy = $state(false)
  let mediaError = $state<ShownError | null>(null)
  let addInput = $state<HTMLInputElement | null>(null)
  let replaceInput = $state<HTMLInputElement | null>(null)
  let replacing = $state<string | null>(null)

  async function changeMedia(run: () => Promise<SocialPost>) {
    mediaBusy = true
    mediaError = null
    try {
      onSaved(await run())
    } catch (err) {
      mediaError = brandShownError(err)
    } finally {
      mediaBusy = false
    }
  }

  function addPicked(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])]
    e.currentTarget.value = ''
    if (files.length) void changeMedia(() => api.addMedia(post.id, files))
  }

  function startReplace(mediaId: string) {
    replacing = mediaId
    replaceInput?.click()
  }

  function replacePicked(e: Event & { currentTarget: HTMLInputElement }) {
    const file = e.currentTarget.files?.[0]
    e.currentTarget.value = ''
    const mediaId = replacing
    replacing = null
    if (file && mediaId) void changeMedia(() => api.replaceMedia(post.id, mediaId, file))
  }

  function move(index: number, by: -1 | 1) {
    const ids = post.media.map((f) => f.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + by, 0, id)
    void changeMedia(() => api.reorderMedia(post.id, ids))
  }

  /** A status's name in the current locale (SOCIAL_STATUS_LABELS stays the tools' English). */
  const statusLabel = (s: SocialPostStatus): string =>
    s === 'draft' ? m.brand_social_status_draft() : s === 'ready' ? m.brand_social_status_ready() : m.brand_social_status_posted()

  function toggleNetwork(n: SocialNetwork) {
    networks = networks.includes(n)
      ? networks.filter((x) => x !== n)
      : SOCIAL_NETWORKS.filter((x) => x === n || networks.includes(x))
    saved = false
  }

  function setCaption(n: SocialNetwork, text: string) {
    captions = { ...captions, [n]: text }
    saved = false
  }

  async function save() {
    saving = true
    error = null
    try {
      const kept: SocialCaptions = {}
      for (const n of networks) {
        const c = captions[n]?.trim()
        if (c) kept[n] = c
      }
      const updated = await api.update(post.id, {
        title,
        networks,
        captions: kept,
        status,
        plannedFor: plannedFor || null,
        ...(isGraphic ? { format, graphic } : {}),
      })
      saved = true
      onSaved(updated)
    } catch (err) {
      error = brandShownError(err)
    } finally {
      saving = false
    }
  }

  async function suggest() {
    suggesting = true
    suggestError = null
    suggestions = null
    try {
      suggestions = await api.suggestCaptions(post.id, {
        networks: post.networks.filter((n) => networks.includes(n)),
        ...(activeLocales.length > 1 && locale ? { locale } : {}),
        ...(brief.trim() ? { brief: brief.trim() } : {}),
      })
    } catch (err) {
      suggestError = brandShownError(err)
    } finally {
      suggesting = false
    }
  }

  async function copy(n: SocialNetwork) {
    await navigator.clipboard.writeText(captions[n] ?? '')
    copied = n
    setTimeout(() => {
      if (copied === n) copied = null
    }, 1500)
  }

  async function downloadGraphic() {
    error = null
    try {
      if (!graphicRoot) throw new Error(m.brand_social_graphic_not_on_page())
      const f = socialFormat(format)
      saveBlob(
        await renderGraphicPng(graphicRoot, f),
        `${fileStem(title)}-${f.width}x${f.height}.png`,
      )
    } catch (err) {
      error = brandShownError(err)
    }
  }

  async function remove() {
    error = null
    try {
      await api.remove(post.id)
      onDeleted(post.id)
    } catch (err) {
      error = brandShownError(err)
    }
  }
</script>

<section class="flex flex-col gap-6" data-testid="social-editor" aria-label={m.brand_social_post_label({ title: post.title })}>
  <div class="flex flex-col gap-3">
    {#if isGraphic}
      {#if style}
        <div
          class={format === 'story'
            ? 'mx-auto w-full max-w-64'
            : format === 'portrait'
              ? 'mx-auto w-full max-w-80'
              : 'w-full'}
        >
          <SocialGraphicView
            setName={style.name}
            cssVars={style.cssVars}
            darkCssVars={style.darkCssVars}
            {format}
            {graphic}
            bind:root={graphicRoot}
          />
        </div>
        <Button variant="outline" size="sm" class="w-fit" onclick={downloadGraphic}>
          {m.brand_social_download_png({ width: socialFormat(format).width, height: socialFormat(format).height })}
        </Button>
      {:else}
        <p
          class="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground"
        >
          {m.brand_social_graphic_needs_style_before()} <a
            class="underline"
            href={resolve('/brand/style' as '/brand')}>{m.brand_social_choose_style()}</a
          > {m.brand_social_to_see_it()}
        </p>
      {/if}
    {:else if isVideo}
      <!-- The person’s own uploaded clip: its text is the post caption. -->
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        class="w-full rounded-lg border border-border"
        src={mediaUrl(post.media[0].id)}
        controls
        preload="metadata"
      ></video>
    {:else}
      <SocialMediaViewer media={post.media} title={post.title} {pdfPages} />
    {/if}
    {#if isVideo}
      <Button
        class="w-fit"
        variant="outline"
        size="sm"
        href={mediaUrl(post.media[0].id, true)}
        download={post.media[0].name}>{m.brand_social_download_file({ name: post.media[0].name })}</Button
      >
    {/if}
  </div>

  {#if !isGraphic}
    <div class="flex flex-col gap-2" data-testid="social-files">
      <span class="text-sm font-medium" id="social-files-label">{m.brand_social_files()}</span>
      <ul class="flex flex-col gap-2" aria-labelledby="social-files-label">
        {#each post.media as file, i (file.id)}
          <li
            class="flex items-center gap-3 rounded-md border border-border p-2"
            aria-label={m.brand_social_file_label({ position: i + 1, name: file.name })}
          >
            <div class="size-12 shrink-0 overflow-hidden rounded bg-muted">
              {#if file.mime.startsWith('image/')}
                <img class="size-full object-cover" src={mediaUrl(file.id)} alt="" />
              {:else if file.mime.startsWith('video/')}
                <!-- The same first-frame poster as the library (#t=0.1, metadata only). -->
                <video
                  class="pointer-events-none size-full object-cover"
                  src="{mediaUrl(file.id)}#t=0.1"
                  preload="metadata"
                  muted
                  playsinline
                ></video>
              {:else}
                <span class="flex size-full items-center justify-center text-xs text-muted-foreground">PDF</span>
              {/if}
            </div>
            <span class="min-w-0 flex-1 truncate text-sm">{file.name}</span>
            {#if post.media.length > 1}
              <Button size="sm" variant="ghost" disabled={mediaBusy || i === 0} onclick={() => move(i, -1)}
                >{m.brand_social_file_earlier()}</Button
              >
              <Button
                size="sm"
                variant="ghost"
                disabled={mediaBusy || i === post.media.length - 1}
                onclick={() => move(i, 1)}>{m.brand_social_file_later()}</Button
              >
            {/if}
            <Button size="sm" variant="outline" disabled={mediaBusy} onclick={() => startReplace(file.id)}
              >{m.brand_social_file_replace()}</Button
            >
            {#if post.media.length > 1}
              <Button
                size="sm"
                variant="ghost"
                disabled={mediaBusy}
                onclick={() => changeMedia(() => api.removeMedia(post.id, file.id))}>{m.brand_social_file_remove()}</Button
              >
            {/if}
          </li>
        {/each}
      </ul>
      <div class="flex items-center gap-3">
        {#if canAdd}
          <Button size="sm" variant="outline" class="w-fit" disabled={mediaBusy} onclick={() => addInput?.click()}
            >{m.brand_social_files_add()}</Button
          >
        {/if}
        {#if mediaBusy}<span class="text-sm text-muted-foreground" role="status">{m.brand_social_file_working()}</span>{/if}
      </div>
      <input
        bind:this={addInput}
        class="hidden"
        type="file"
        multiple
        accept={SOCIAL_IMAGE_TYPES.join(',')}
        data-testid="social-files-add-input"
        onchange={addPicked}
      />
      <input
        bind:this={replaceInput}
        class="hidden"
        type="file"
        {accept}
        data-testid="social-files-replace-input"
        onchange={replacePicked}
      />
      {#if mediaError}
        <ErrorNotice
          error={mediaError.error}
          agent={mediaError.agent}
          attempted="Changing the files of a social post (Brand › Social)"
        />
      {/if}
    </div>
  {/if}

  <div class="flex flex-col gap-1.5">
    <Label for="social-title">{m.brand_social_title()}</Label>
    <Input id="social-title" bind:value={title} oninput={() => (saved = false)} />
  </div>

  {#if isGraphic}
    <fieldset class="flex flex-col gap-3">
      <legend class="mb-2 text-sm font-medium">{m.brand_social_graphic()}</legend>
      <div class="flex flex-wrap gap-2" role="group" aria-label={m.brand_social_format()}>
        {#each SOCIAL_FORMATS as f (f.id)}
          <Button
            size="sm"
            variant={format === f.id ? 'secondary' : 'ghost'}
            aria-pressed={format === f.id}
            onclick={() => ((format = f.id), (saved = false))}
          >
            {f.label} · {f.ratio}
          </Button>
        {/each}
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="social-headline">{m.brand_material_headline()}</Label>
        <Input id="social-headline" bind:value={graphic.headline} oninput={() => (saved = false)} />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="social-body">{m.brand_material_text()}</Label>
        <Textarea
          id="social-body"
          rows={2}
          bind:value={graphic.body}
          oninput={() => (saved = false)}
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="social-cta">{m.brand_material_button()}</Label>
        <Input id="social-cta" bind:value={graphic.cta} oninput={() => (saved = false)} />
      </div>
      <div
        class="inline-flex w-fit rounded-md border border-border p-0.5"
        role="group"
        aria-label={m.brand_social_graphic_theme()}
      >
        {#each ['light', 'dark'] as const as md (md)}
          <Button
            size="sm"
            variant={graphic.mode === md ? 'default' : 'ghost'}
            aria-pressed={graphic.mode === md}
            onclick={() => ((graphic.mode = md), (saved = false))}
          >
            {md === 'light' ? m.brand_material_light() : m.brand_material_dark()}
          </Button>
        {/each}
      </div>
    </fieldset>
  {/if}

  <div class="flex flex-col gap-2">
    <span class="text-sm font-medium" id="social-networks-label">{m.brand_social_networks()}</span>
    <div class="flex flex-wrap gap-2" role="group" aria-labelledby="social-networks-label">
      {#each SOCIAL_NETWORKS as n (n)}
        <Button
          size="sm"
          variant={networks.includes(n) ? 'secondary' : 'ghost'}
          aria-pressed={networks.includes(n)}
          onclick={() => toggleNetwork(n)}
        >
          {SOCIAL_NETWORK_LABELS[n]}
        </Button>
      {/each}
    </div>
  </div>

  <div class="flex flex-wrap items-end gap-4">
    <div class="flex flex-col gap-2">
      <span class="text-sm font-medium" id="social-status-label">{m.brand_social_status()}</span>
      <div
        class="inline-flex w-fit rounded-md border border-border p-0.5"
        role="group"
        aria-labelledby="social-status-label"
      >
        {#each SOCIAL_STATUSES as s (s)}
          <Button
            size="sm"
            variant={status === s ? 'default' : 'ghost'}
            aria-pressed={status === s}
            onclick={() => ((status = s), (saved = false))}
          >
            {statusLabel(s)}
          </Button>
        {/each}
      </div>
    </div>
    <div class="flex flex-col gap-1.5">
      <Label for="social-planned">{m.brand_social_planned_for()}</Label>
      <Input
        id="social-planned"
        type="date"
        class="w-44"
        bind:value={plannedFor}
        oninput={() => (saved = false)}
      />
    </div>
  </div>

  <div class="flex flex-col gap-4">
    <h3 class="text-sm font-medium">{m.brand_social_captions()}</h3>
    {#if networks.length === 0}
      <p class="text-sm text-muted-foreground">{m.brand_social_pick_network()}</p>
    {/if}
    {#each networks as n (n)}
      <div class="flex flex-col gap-1.5">
        <div class="flex items-center justify-between gap-2">
          <Label for="caption-{n}">{SOCIAL_NETWORK_LABELS[n]}</Label>
          <span class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground tabular-nums"
              >{(captions[n] ?? '').length} / {NETWORK_CAPTION_LIMITS[n]}</span
            >
            <Button size="sm" variant="ghost" onclick={() => copy(n)} disabled={!captions[n]}>
              {copied === n ? m.brand_social_copied() : m.brand_social_copy()}
            </Button>
          </span>
        </div>
        <Textarea
          id="caption-{n}"
          rows={4}
          maxlength={NETWORK_CAPTION_LIMITS[n]}
          value={captions[n] ?? ''}
          oninput={(e) => setCaption(n, e.currentTarget.value)}
        />
      </div>
    {/each}

    {#if post.networks.some((n) => networks.includes(n))}
      <div class="flex flex-col gap-3 rounded-lg border border-border p-4">
        <div class="flex flex-col gap-1.5">
          <Label for="social-brief"
            >{m.brand_social_brief_label()} <span class="font-normal text-muted-foreground"
              >{m.brand_social_optional()}</span
            ></Label
          >
          <Input
            id="social-brief"
            bind:value={brief}
            placeholder={m.brand_social_brief_placeholder()}
          />
        </div>
        {#if activeLocales.length > 1}
          <div class="flex flex-col gap-1.5">
            <Label for="social-locale">{m.brand_social_language()}</Label>
            <select
              id="social-locale"
              class="h-9 w-fit rounded-md border border-border bg-background px-2 text-sm"
              bind:value={locale}
            >
              {#each activeLocales as l (l)}<option value={l}>{l}</option>{/each}
            </select>
          </div>
        {/if}
        <Button variant="outline" size="sm" class="w-fit" onclick={suggest} disabled={suggesting}>
          {suggesting ? m.brand_social_suggesting() : m.brand_social_suggest_captions()}
        </Button>
        {#if suggestError}
          <ErrorNotice
            error={suggestError.error}
            agent={suggestError.agent}
            attempted="Suggesting captions for a social post (Brand › Social)"
          />
        {/if}
        {#if suggestions}
          {#if !suggestions.voice}
            <p class="text-xs text-muted-foreground">
              {m.brand_social_no_voice()}
            </p>
          {/if}
          <div class="flex flex-col gap-4" data-testid="caption-suggestions">
            {#each Object.entries(suggestions.captions) as [network, variants] (network)}
              <div class="flex flex-col gap-2">
                <span class="text-xs font-medium tracking-wide text-muted-foreground uppercase"
                  >{SOCIAL_NETWORK_LABELS[network as SocialNetwork]}</span
                >
                <ul class="flex flex-col gap-2">
                  {#each variants ?? [] as text, i (i)}
                    <li class="flex items-start justify-between gap-3 rounded-md bg-muted/50 p-3">
                      <p class="text-sm whitespace-pre-line">{text}</p>
                      <Button
                        size="sm"
                        variant="ghost"
                        onclick={() => setCaption(network as SocialNetwork, text)}>{m.brand_social_use()}</Button
                      >
                    </li>
                  {/each}
                </ul>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {:else if networks.length > 0}
      <p class="text-xs text-muted-foreground">
        {m.brand_social_save_first()}
      </p>
    {/if}
  </div>

  {#if error}
    <ErrorNotice
      error={error.error}
      agent={error.agent}
      attempted="Saving, exporting or deleting a social post (Brand › Social)"
    />
  {/if}

  <div class="flex flex-wrap items-center gap-3 border-t border-border pt-4">
    <Button onclick={save} disabled={saving || networks.length === 0 || !title.trim()}
      >{saving ? m.brand_social_saving() : m.brand_social_save()}</Button
    >
    {#if saved}<span class="text-sm text-muted-foreground" role="status">{m.brand_social_saved()}</span>{/if}
    <span class="flex-1"></span>
    {#if confirmDelete}
      <span class="text-sm text-muted-foreground"
        >{post.media.length ? m.brand_social_delete_confirm_files() : m.brand_social_delete_confirm()}</span
      >
      <Button variant="destructive" size="sm" onclick={remove}>{m.brand_social_delete()}</Button>
      <Button variant="ghost" size="sm" onclick={() => (confirmDelete = false)}>{m.brand_social_keep()}</Button>
    {:else}
      <Button variant="ghost" size="sm" onclick={() => (confirmDelete = true)}>{m.brand_social_delete_ellipsis()}</Button>
    {/if}
  </div>
</section>
