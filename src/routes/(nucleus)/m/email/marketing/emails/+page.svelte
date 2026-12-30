<script lang="ts">
  import type { PageProps } from './$types'
  import ImagePlus from '@lucide/svelte/icons/image-plus'
  import Plus from '@lucide/svelte/icons/plus'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import X from '@lucide/svelte/icons/x'
  import { deserialize, enhance } from '$app/forms'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import MailThumb from '$lib/components/email/mail-thumb.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { SearchField } from '$lib/components/ui/search-field'
  import { Spinner } from '$lib/components/ui/spinner'
  import { Textarea } from '$lib/components/ui/textarea'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { getLocale } from '$lib/paraglide/runtime.js'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The studio's start page: say what to send and the editor writes it, take a layout by its picture, or go on with
   * an email. A new email gets its name from what it was started with; name, purpose and tags are changed in the editor.
   */
  let { data, form }: PageProps = $props()
  const tagsError = $derived(form?.action === 'tags' ? shownErrorOf(form) : null)

  // ─── a new email ────────────────────────────────────────────────────────────

  type Picture = { id: string; name: string; path: string }
  let words = $state('')
  let pictures = $state<Picture[]>([])
  let uploading = $state(0)
  let opening = $state<string | null>(null)
  let failure = $state<ShownError | null>(null)
  let files = $state<HTMLInputElement | null>(null)

  /** The start of what was asked, cut at a word: the email's name until it has a subject. */
  function nameOf(text: string): string {
    const line = text.trim().split('\n')[0]!.trim()
    if (line.length <= 48) return line
    const cut = line.slice(0, 48)
    return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 24)).trim()}…`
  }

  async function create(start: string, name: string, description = '', write = false) {
    if (opening) return
    opening = write ? 'write' : start
    failure = null
    const body = new FormData()
    body.append('name', name)
    body.append('start', start)
    body.append('description', description)
    try {
      const res = await fetch('?/create', { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } })
      const result = deserialize(await res.text())
      if (result.type === 'redirect') {
        const state = write ? { writeEmail: { description, pictures: pictures.map((p) => p.path) } } : {}
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- the server's own redirect to the new email
        await goto(result.location, { state })
        return
      }
      failure = (result.type === 'failure' ? shownErrorOf(result.data) : null) ?? { error: m.email_save_failed(), agent: null }
    } catch {
      failure = { error: m.email_offline(), agent: null }
    }
    opening = null
  }
  function write() {
    const text = words.trim()
    if (text && uploading === 0) void create('empty', nameOf(text), text, true)
  }

  /** Pictures go to the email picture library, where every email can use them. */
  async function upload(list: FileList | null) {
    failure = null
    for (const file of list ?? []) {
      uploading += 1
      const body = new FormData()
      body.append('file', file)
      body.append('kind', 'image')
      body.append('name', file.name)
      try {
        const res = await fetch('/api/mail/asset-upload', { method: 'POST', body })
        const out = (await res.json().catch(() => null)) as { id?: string; name?: string; path?: string; error?: string } | null
        if (res.ok && out?.id && out.path) pictures = [...pictures.filter((p) => p.id !== out.id), { id: out.id, name: out.name ?? file.name, path: out.path }]
        else failure = shownErrorOf(out) ?? { error: m.email_asset_upload_failed({ status: res.status }), agent: null }
      } catch {
        failure = { error: m.email_offline(), agent: null }
      }
      uploading -= 1
    }
    if (files) files.value = ''
  }

  // ─── the emails there are ───────────────────────────────────────────────────

  /** Every selected tag must be on the email; or only the untagged ones. */
  let selected = $state<string[]>([])
  let untaggedOnly = $state(false)
  let query = $state('')
  let editing = $state<string | null>(null)
  const allTags = $derived([...new Set(data.emails.flatMap((e) => e.tags))].sort((a, b) => a.localeCompare(b)))
  const shown = $derived(
    data.emails.filter((e) => {
      if (untaggedOnly && e.tags.length > 0) return false
      if (selected.length > 0 && !selected.every((t) => e.tags.includes(t))) return false
      const q = query.trim().toLowerCase()
      return !q || [e.name, e.subject, ...e.tags].some((t) => t.toLowerCase().includes(q))
    }),
  )
  function toggle(tag: string) {
    untaggedOnly = false
    selected = selected.includes(tag) ? selected.filter((t) => t !== tag) : [...selected, tag]
  }
  const USE = {
    draft: { label: m.email_use_draft, dot: 'off' },
    scheduled: { label: m.email_use_scheduled, dot: 'wait' },
    sending: { label: m.email_use_sending, dot: 'wait' },
    sent: { label: m.email_use_sent, dot: 'on' },
    flow: { label: m.email_use_flow, dot: 'on' },
    confirmation: { label: m.email_use_confirmation, dot: 'on' },
  } as const
  const when = (iso: string) => new Date(iso).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
  /** A tile's button or link; its focus ring is on the picture inside (`tile`). */
  const tileBox = 'group/tile flex min-w-0 flex-col outline-hidden'
  const tile = 'rounded-xl shadow-(--field-shadow) group-hover/tile:ring-2 group-hover/tile:ring-ring group-focus-visible/tile:ring-2 group-focus-visible/tile:ring-ring'
</script>

<svelte:head><title>{docTitle(m.email_owl_emails_title(), m.wish_area_email())}</title></svelte:head>

<div class="flex max-w-6xl flex-col gap-10 pt-8">
  {#if data.email.isAdmin}
    <section class="flex flex-col gap-4" aria-labelledby="email-start">
      <Heading level={1} as="h2" id="email-start">{m.email_start_title()}</Heading>
      <form
        class="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-(--field-shadow)"
        onsubmit={(e) => {
          e.preventDefault()
          write()
        }}
        data-testid="owl-email-create"
      >
        <Textarea
          bind:value={words}
          rows={3}
          disabled={opening !== null}
          aria-label={m.email_start_title()}
          placeholder={m.email_start_placeholder()}
          class="px-2 shadow-none"
          onkeydown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              write()
            }
          }}
          data-testid="owl-email-words"
        />
        {#if pictures.length > 0}
          <ul class="flex flex-wrap items-center gap-2" data-testid="owl-email-pictures">
            {#each pictures as p (p.id)}
              <li class="relative flex size-16 items-center justify-center overflow-hidden rounded-lg bg-muted">
                <img src={p.path} alt={p.name} class="size-full object-cover" />
                <span class="absolute top-1 right-1 flex items-center">
                  <Button variant="secondary" size="icon-xs" aria-label={m.email_start_picture_remove({ name: p.name })} title={m.email_start_picture_remove({ name: p.name })} onclick={() => (pictures = pictures.filter((x) => x.id !== p.id))}><X /></Button>
                </span>
              </li>
            {/each}
          </ul>
        {/if}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <input bind:this={files} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple class="sr-only" tabindex="-1" aria-hidden="true" onchange={(e) => void upload(e.currentTarget.files)} data-testid="owl-email-files" />
          <Button variant="ghost" disabled={opening !== null || uploading > 0} onclick={() => files?.click()}>
            {#if uploading > 0}<Spinner />{m.email_asset_uploading()}{:else}<ImagePlus />{m.email_start_pictures()}{/if}
          </Button>
          <Button type="submit" disabled={!words.trim() || opening !== null || uploading > 0} data-testid="owl-email-write"><Sparkles />{opening === 'write' ? m.email_start_opening() : m.email_start_write()}</Button>
        </div>
      </form>
      {#if failure}<ErrorNotice {...failure} attempted={m.email_start_title()} />{/if}
    </section>

    <section class="flex flex-col gap-4" aria-labelledby="email-layouts">
      <Heading level={2} id="email-layouts">{m.email_start_layouts()}</Heading>
      <div class="grid grid-cols-2 gap-4 @lg:grid-cols-3 @4xl:grid-cols-6 {data.layouts.length > 6 ? '@4xl:grid-cols-7' : ''}" data-testid="owl-email-layouts">
        {#each data.layouts as l (l.key)}
          <button type="button" class="{tileBox} gap-2 text-left" disabled={opening !== null} aria-busy={opening === l.key} onclick={() => void create(l.key, l.name)} data-testid={`owl-layout-${l.key}`}>
            {#if l.key === 'empty'}
              <span class="flex aspect-4/5 w-full items-center justify-center bg-card {tile}"><Plus class="size-5 text-muted-foreground" aria-hidden="true" /></span>
            {:else}
              <MailThumb html={l.html} ratio="4/5" class="bg-card transition-opacity {tile} {opening === l.key ? 'opacity-50' : ''}" />
            {/if}
            <span class="flex min-w-0 flex-col">
              <span class="type-label truncate">{l.name}</span>
              <Text size="small" tone="muted">{l.use}</Text>
            </span>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <section class="flex flex-col gap-4" aria-labelledby="email-yours">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <Heading level={2} id="email-yours">{m.email_start_yours()}</Heading>
      {#if data.emails.length > 0}
        <div class="flex min-w-0 flex-wrap items-center gap-2" data-testid="owl-email-filter">
          {#each allTags as tag (tag)}
            <Button variant={selected.includes(tag) ? 'secondary' : 'ghost'} size="xs" aria-pressed={selected.includes(tag)} onclick={() => toggle(tag)}>{tag}</Button>
          {/each}
          {#if allTags.length > 0}
            <Button
              variant={untaggedOnly ? 'secondary' : 'ghost'}
              size="xs"
              aria-pressed={untaggedOnly}
              onclick={() => {
                untaggedOnly = !untaggedOnly
                selected = []
              }}>{m.email_template_untagged()}</Button
            >
          {/if}
          <SearchField bind:value={query} placeholder={m.email_template_search()} aria-label={m.email_template_search()} containerClass="w-56" />
        </div>
      {/if}
    </div>
    {#if tagsError}<ErrorNotice {...tagsError} />{/if}
    {#if data.emails.length === 0}
      <Text as="p" tone="muted" data-testid="owl-emails-empty">{m.email_start_none()}</Text>
    {:else if shown.length === 0}
      <Text as="p" tone="muted">{m.email_template_none_match()}</Text>
    {:else}
      <ul class="grid gap-x-5 gap-y-8 @md:grid-cols-2 @3xl:grid-cols-3" data-testid="owl-emails">
        {#each shown as e (e.id)}
          <li class="flex min-w-0 flex-col gap-2.5">
            <a class="{tileBox} gap-2.5" href={resolve(`/m/email/marketing/emails/${e.id}`)} title={e.description ?? undefined} data-testid={`owl-email-row-${e.name}`}>
              {#key e.updatedAt}<MailThumb src={resolve(`/m/email/marketing/emails/${e.id}/export`)} ratio="1/1" class="bg-card {tile}" />{/key}
              <span class="flex min-w-0 flex-col">
                <span class="type-label truncate">{e.name}</span>
                <Text size="small" tone="muted" truncate>{e.subject}</Text>
              </span>
            </a>
            <div class="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
              <Badge variant="secondary" dot={USE[e.use].dot}>{USE[e.use].label()}</Badge>
              <Text size="small" tone="muted">{m.email_edited({ date: when(e.updatedAt) })}</Text>
              {#if editing !== e.id}
                {#each e.tags as tag (tag)}<Badge variant="outline">{tag}</Badge>{/each}
                {#if data.email.isAdmin}<Button variant="ghost" size="xs" onclick={() => (editing = e.id)}>{m.email_template_edit_tags()}</Button>{/if}
              {/if}
            </div>
            {#if editing === e.id}
              <form
                method="POST"
                action="?/tags"
                class="flex items-center gap-2"
                use:enhance={() =>
                  async ({ update, result }) => {
                    await update({ reset: false })
                    if (result.type === 'success') editing = null
                  }}
              >
                <input type="hidden" name="id" value={e.id} />
                <Input name="tags" value={e.tags.join(', ')} dictation={false} class="min-w-0 flex-1" aria-label={m.email_template_tags()} placeholder={m.email_template_tags_placeholder()} />
                <Button type="submit" variant="outline">{m.graph_save()}</Button>
              </form>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>
