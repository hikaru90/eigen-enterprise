<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import AiStreamFeed from '$lib/components/ai/ai-stream-feed.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import * as Item from '$lib/components/ui/item'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { Textarea } from '$lib/components/ui/textarea'
  import { applyAiStreamEvent, createAiFeedReducer, readAiStream, type AiFeedLine, type AiStreamEvent } from '$lib/ai/stream-feed'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Marketing mail › Design (Owlery's design system): the email design values on top of the Brand
   * (the Brand stays the source; a value set here narrows it for mail), a proposal from the
   * company website to accept, the design notes the builder's AI follows, the asset library and
   * the sections saved from the builder. Every button is an email.* tool's service call.
   */
  let { data, form }: PageProps = $props()

  const isAdmin = $derived(data.email.isAdmin)
  const COLOR = new Set(['primary', 'primaryForeground', 'accent', 'accentForeground', 'background', 'surface', 'foreground', 'muted', 'mutedForeground', 'border'])
  let busy = $state<string | null>(null)

  const feedback = (action: string) => (form && form.action === action ? (form as { ok?: boolean; error?: string; usedBy?: string[]; updated?: Array<{ name: string }>; keptIn?: string[] }) : null)
  const enhanced = (action: string) => () => {
    busy = action
    return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
      await update({ reset: false })
      busy = null
    }
  }

  // ─── the website proposal (streamed) ─────────────────────────────────────

  let siteUrl = $state('')
  let inferBusy = $state(false)
  let inferStatus = $state('')
  let inferError = $state<string | null>(null)
  let inferFeed = $state<AiFeedLine[]>([])
  let inferAbort: AbortController | null = null

  /** Streams one AI route's events into a feed; returns the `done` event. */
  async function streamInto(
    url: string,
    body: unknown,
    signal: AbortSignal,
    sink: { feed: (f: AiFeedLine[]) => void; status: (s: string) => void; error: (e: string) => void },
    first: string,
  ): Promise<Record<string, unknown> | null> {
    const reducer = createAiFeedReducer()
    applyAiStreamEvent(reducer, { type: 'user', message: first })
    sink.feed(reducer.feed)
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(body), signal })
    if (!res.ok) {
      const out = (await res.json().catch(() => null)) as { message?: string } | null
      throw new Error(out?.message ?? m.email_ai_failed({ status: res.status }))
    }
    let done: Record<string, unknown> | null = null
    await readAiStream(res, (event) => {
      if (event.type === 'done') done = event
      else if (event.type === 'error') sink.error(String(event.message ?? ''))
      else if (event.type === 'cancelled') sink.status(String(event.message ?? m.email_ai_stopped()))
      else {
        const s = applyAiStreamEvent(reducer, event as AiStreamEvent)
        sink.feed(reducer.feed)
        if (s) sink.status(s)
      }
    })
    return done
  }

  async function propose() {
    if (!siteUrl.trim()) return
    inferBusy = true
    inferError = null
    inferStatus = m.email_ai_starting()
    inferAbort = new AbortController()
    try {
      const done = await streamInto(
        '/m/email/marketing/design/infer',
        { url: siteUrl.trim() },
        inferAbort.signal,
        { feed: (f) => (inferFeed = f), status: (s) => (inferStatus = s), error: (e) => (inferError = e) },
        siteUrl.trim(),
      )
      if (done) {
        inferStatus = m.email_design_proposal_ready()
        await invalidateAll()
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') inferStatus = m.email_ai_stopped()
      else inferError = err instanceof Error ? err.message : String(err)
    } finally {
      inferBusy = false
      inferAbort = null
    }
  }

  // ─── assets ──────────────────────────────────────────────────────────────

  let uploadKind = $state<'image' | 'logo' | 'font'>('image')
  let uploadBusy = $state(false)
  let uploadError = $state<string | null>(null)
  let dragging = $state(false)
  let uploadInput = $state<HTMLInputElement | null>(null)

  async function upload(files: FileList | null | undefined) {
    const list = [...(files ?? [])]
    if (list.length === 0) return
    uploadBusy = true
    uploadError = null
    try {
      for (const file of list) {
        const body = new FormData()
        body.append('file', file)
        body.append('kind', uploadKind)
        body.append('name', file.name)
        const res = await fetch('/api/mail/asset-upload', { method: 'POST', body })
        if (!res.ok) {
          const out = (await res.json().catch(() => null)) as { error?: string } | null
          uploadError = `${file.name}: ${out?.error ?? m.email_asset_upload_failed({ status: res.status })}`
          break
        }
      }
      await invalidateAll()
    } finally {
      uploadBusy = false
    }
  }

  let copied = $state<string | null>(null)
  async function copyUrl(url: string) {
    await navigator.clipboard.writeText(url)
    copied = url
  }

  const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

  // ─── saved sections: AI edit (streamed draft, saved with the form) ───────

  let htmlDrafts = $state<Record<string, string>>({})
  let aiFor = $state<string | null>(null)
  let aiInstruction = $state('')
  let aiBusy = $state(false)
  let aiStatus = $state('')
  let aiError = $state<string | null>(null)
  let aiFeed = $state<AiFeedLine[]>([])
  let aiAbort: AbortController | null = null

  async function runSectionAi(id: string) {
    const instruction = aiInstruction.trim()
    if (!instruction) return
    aiBusy = true
    aiError = null
    aiStatus = m.email_ai_starting()
    aiAbort = new AbortController()
    try {
      const done = await streamInto(
        `/m/email/marketing/design/sections/${id}/ai`,
        { instruction },
        aiAbort.signal,
        { feed: (f) => (aiFeed = f), status: (s) => (aiStatus = s), error: (e) => (aiError = e) },
        instruction,
      )
      if (done && typeof done.html === 'string') {
        htmlDrafts = { ...htmlDrafts, [id]: done.html }
        aiStatus = m.email_design_section_ai_done()
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') aiStatus = m.email_ai_stopped()
      else aiError = err instanceof Error ? err.message : String(err)
    } finally {
      aiBusy = false
      aiAbort = null
    }
  }

  /** A saved section as a document for its preview (sandboxed, no scripts). */
  const sectionDoc = (html: string) => `<!DOCTYPE html><html><body style="margin:0;padding:12px;background:${data.design.tokens.background ?? '#ffffff'}"><div style="max-width:620px;margin:0 auto;background:${data.design.tokens.surface ?? '#ffffff'}">${html}</div></body></html>`
</script>

<svelte:head><title>{docTitle(m.email_design_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-4 space-y-8" data-testid="email-design">
  <header>
    <Heading level={1}>{m.email_design_title()}</Heading>
    <p class="mt-1 max-w-3xl text-sm text-muted-foreground">{m.email_design_intro()}</p>
  </header>

  {#if data.brand}
    <Item.Root variant="muted" class="flex-wrap" data-testid="email-design-brand">
      <Item.Content class="min-w-60">
        <Item.Title>{m.email_design_from_brand_title({ name: data.brand.name })}</Item.Title>
        <Item.Description class="line-clamp-none">{m.email_design_from_brand_text({ sections: data.brand.sections.join(', ') })}</Item.Description>
      </Item.Content>
      <Item.Actions><Button variant="outline" href="/brand/style">{m.email_design_from_brand_open()}</Button></Item.Actions>
    </Item.Root>
  {/if}

  <!-- Design values -->
  <section aria-labelledby="design-values" class="space-y-3">
    <Heading level={3} as="h2" id="design-values">{m.email_design_values()}</Heading>
    <p class="max-w-3xl text-sm text-muted-foreground">
      {data.design.brandSource === 'visual_set' ? m.email_design_values_from_set() : m.email_design_values_from_app()}
    </p>
    <form method="POST" action="?/tokens" use:enhance={enhanced('tokens')} class="space-y-2" data-testid="design-tokens">
      <div class="overflow-x-auto rounded-lg border border-border">
        <table class="w-full text-sm">
          <thead class="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr><th class="px-3 py-2">{m.email_design_token()}</th><th class="px-3 py-2">{m.email_design_brand_value()}</th><th class="px-3 py-2">{m.email_design_email_value()}</th></tr>
          </thead>
          <tbody>
            {#each data.tokenNames as t (t)}
              {@const own = data.design.emailTokens[t]}
              <tr class="border-t border-border">
                <td class="px-3 py-1.5 font-mono text-xs">{t}</td>
                <td class="px-3 py-1.5">
                  <span class="flex items-center gap-2">
                    {#if COLOR.has(t)}<span class="size-4 shrink-0 rounded-sm border border-border" style:background-color={data.design.brandTokens[t]} aria-hidden="true"></span>{/if}
                    <span class="truncate font-mono text-xs">{data.design.brandTokens[t]}</span>
                  </span>
                </td>
                <td class="px-3 py-1.5">
                  <span class="flex items-center gap-2">
                    {#if COLOR.has(t) && own}<span class="size-4 shrink-0 rounded-sm border border-border" style:background-color={own} aria-hidden="true"></span>{/if}
                    <Input name={`token_${t}`} value={own ?? ''} placeholder={m.email_design_follows_brand()} class="h-5 font-mono text-xs" disabled={!isAdmin} data-testid={`design-token-${t}`} />
                  </span>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if isAdmin}
        <div class="flex items-center gap-3">
          <Button type="submit" disabled={busy === 'tokens'}>{m.email_design_save_values()}</Button>
          <span class="text-xs text-muted-foreground">{m.email_design_values_help()}</span>
        </div>
      {/if}
      {#if feedback('tokens')?.ok}<p class="text-sm" role="status">{m.email_saved()}</p>{/if}
      {#if shownErrorOf(feedback('tokens'))}<ErrorNotice {...shownErrorOf(feedback('tokens'))!} />{/if}
    </form>
  </section>

  <!-- From the website -->
  {#if isAdmin}
    <section aria-labelledby="design-infer" class="space-y-3">
      <Heading level={3} as="h2" id="design-infer">{m.email_design_infer_title()}</Heading>
      <p class="max-w-3xl text-sm text-muted-foreground">{m.email_design_infer_intro()}</p>
      <div class="flex max-w-xl gap-2">
        <Input bind:value={siteUrl} placeholder="https://example.com" disabled={inferBusy} data-testid="design-infer-url" />
        {#if inferBusy}
          <Button variant="outline" onclick={() => inferAbort?.abort()}>{m.email_ai_stop()}</Button>
        {:else}
          <Button onclick={() => void propose()} disabled={!siteUrl.trim()} data-testid="design-infer-run">{m.email_design_infer_run()}</Button>
        {/if}
      </div>
      {#if inferBusy || inferFeed.length > 0}
        <AiStreamFeed lines={inferFeed} busy={inferBusy} status={inferStatus} error={inferError} class="max-w-3xl" />
      {/if}
    </section>
  {/if}

  {#if data.design.proposal}
    {@const p = data.design.proposal}
    <section aria-labelledby="design-proposal" class="space-y-3 rounded-lg border border-ring/40 p-4" data-testid="design-proposal">
      <Heading level={3} as="h2" id="design-proposal">{m.email_design_proposal_title({ url: p.sourceUrl })}</Heading>
      <form method="POST" action="?/accept" use:enhance={enhanced('accept')} class="space-y-3">
        {#if Object.keys(p.tokens).length === 0}
          <p class="text-sm text-muted-foreground">{m.email_design_proposal_no_values()}</p>
        {:else}
          <ul class="space-y-1.5">
            {#each Object.entries(p.tokens) as [t, v] (t)}
              <li>
                <label class="flex items-center gap-2 text-sm">
                  <Checkbox name="token" value={t} checked disabled={!isAdmin} />
                  <span class="w-36 font-mono text-xs">{t}</span>
                  {#if COLOR.has(t)}<span class="size-4 rounded-sm border border-border" style:background-color={v} aria-hidden="true"></span>{/if}
                  <span class="font-mono text-xs">{v}</span>
                  <span class="text-xs text-muted-foreground">{m.email_design_proposal_now({ value: data.design.tokens[t] ?? '' })}</span>
                </label>
              </li>
            {/each}
          </ul>
        {/if}
        <label class="flex items-center gap-2 text-sm">
          <Checkbox name="notes" checked disabled={!isAdmin} />
          {m.email_design_proposal_take_notes()}
        </label>
        <details class="rounded-md border border-border px-3 py-2">
          <summary class="cursor-pointer text-sm">{m.email_design_proposal_notes()}</summary>
          <pre class="mt-2 max-h-72 overflow-auto text-xs whitespace-pre-wrap">{p.notes}</pre>
        </details>
        {#if p.assetIds.length > 0}<p class="text-xs text-muted-foreground">{m.email_design_proposal_assets({ count: p.assetIds.length })}</p>{/if}
        {#if isAdmin}
          <div class="flex gap-2">
            <Button type="submit" disabled={busy === 'accept'} data-testid="design-accept">{m.email_design_accept()}</Button>
            <Button type="submit" variant="outline" formaction="?/dismiss" disabled={busy === 'accept'}>{m.email_design_dismiss()}</Button>
          </div>
        {/if}
      </form>
      {#each ['accept', 'dismiss'] as a (a)}
        {#if shownErrorOf(feedback(a))}<ErrorNotice {...shownErrorOf(feedback(a))!} />{/if}
      {/each}
    </section>
  {/if}

  <!-- Notes -->
  <section aria-labelledby="design-notes" class="space-y-3">
    <Heading level={3} as="h2" id="design-notes">{m.email_design_notes()}</Heading>
    <p class="max-w-3xl text-sm text-muted-foreground">{m.email_design_notes_intro()}</p>
    <form method="POST" action="?/notes" use:enhance={enhanced('notes')} class="max-w-3xl space-y-2">
      <Textarea name="notes" rows={10} value={data.design.notes} disabled={!isAdmin} class="font-mono text-xs" data-testid="design-notes" />
      {#if isAdmin}<Button type="submit" disabled={busy === 'notes'}>{m.email_design_save_notes()}</Button>{/if}
      {#if feedback('notes')?.ok}<p class="text-sm" role="status">{m.email_saved()}</p>{/if}
      {#if shownErrorOf(feedback('notes'))}<ErrorNotice {...shownErrorOf(feedback('notes'))!} />{/if}
    </form>
  </section>

  <!-- Assets -->
  <section aria-labelledby="design-assets" class="space-y-3">
    <Heading level={3} as="h2" id="design-assets">{m.email_design_assets()}</Heading>
    <p class="max-w-3xl text-sm text-muted-foreground">{m.email_design_assets_intro()}</p>
    {#if isAdmin}
      <div class="flex max-w-3xl flex-wrap items-center gap-2">
        <NativeSelect bind:value={uploadKind} aria-label={m.email_asset_kind()}>
          <option value="image">{m.email_asset_kind_image()}</option>
          <option value="logo">{m.email_asset_kind_logo()}</option>
          <option value="font">{m.email_asset_kind_font()}</option>
        </NativeSelect>
        <div
          role="button"
          tabindex="0"
          class="flex min-w-60 flex-1 cursor-pointer items-center justify-center rounded-md border border-dashed px-3 py-3 text-sm {dragging ? 'border-ring bg-muted/60' : 'border-border text-muted-foreground hover:bg-muted/40'}"
          ondragover={(e) => {
            e.preventDefault()
            dragging = true
          }}
          ondragleave={() => (dragging = false)}
          ondrop={(e) => {
            e.preventDefault()
            dragging = false
            void upload(e.dataTransfer?.files)
          }}
          onclick={() => uploadInput?.click()}
          onkeydown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              uploadInput?.click()
            }
          }}
          data-testid="design-upload"
        >
          {uploadBusy ? m.email_asset_uploading() : m.email_asset_drop_many()}
        </div>
        <input
          bind:this={uploadInput}
          type="file"
          multiple
          class="hidden"
          accept={uploadKind === 'font' ? '.woff2,.woff,.ttf,.otf' : 'image/png,image/jpeg,image/gif,image/webp'}
          onchange={(e) => {
            void upload(e.currentTarget.files)
            e.currentTarget.value = ''
          }}
        />
      </div>
      {#if uploadError}<p class="text-sm text-destructive" role="alert">{uploadError}</p>{/if}
    {/if}
    {#if data.assets.length === 0}
      <p class="text-sm text-muted-foreground">{m.email_design_no_assets()}</p>
    {:else}
      <ul class="grid gap-3 sm:grid-cols-2 @3xl:grid-cols-3" data-testid="design-asset-list">
        {#each data.assets as a (a.id)}
          <li class="space-y-2 rounded-lg border border-border p-3">
            <div class="flex h-28 items-center justify-center overflow-hidden rounded-md bg-muted/40">
              {#if a.kind === 'font'}
                <span class="type-section text-muted-foreground">Aa</span>
              {:else}
                <img src={a.path} alt={a.name} class="max-h-full max-w-full object-contain" loading="lazy" />
              {/if}
            </div>
            <p class="truncate text-sm font-medium" title={a.name}>{a.name}</p>
            <p class="text-xs text-muted-foreground">{a.kind} · {a.mime} · {kb(a.size)}</p>
            <Button variant="link" class="h-auto justify-start p-0 text-xs font-normal text-foreground" onclick={() => void copyUrl(a.url)}>
              {copied === a.url ? m.email_asset_copied() : m.email_asset_copy_url()}
            </Button>
            {#if isAdmin}
              <form method="POST" action="?/asset" enctype="multipart/form-data" use:enhance={enhanced('asset')} class="flex flex-wrap items-center gap-1.5">
                <input type="hidden" name="id" value={a.id} />
                <Input name="name" value={a.name} class="h-5 flex-1 text-xs" aria-label={m.coworkers_field_name()} />
                <input type="file" name="file" class="w-full text-xs" aria-label={m.email_asset_replace()} />
                <Button type="submit" size="xs" variant="outline">{m.email_asset_save()}</Button>
              </form>
              <form method="POST" action="?/deleteAsset" use:enhance={enhanced('deleteAsset')} class="flex items-center gap-2">
                <input type="hidden" name="id" value={a.id} />
                <label class="flex items-center gap-2 text-xs text-muted-foreground"><Checkbox name="force" />{m.email_asset_force()}</label>
                <Button
                  type="submit"
                  size="xs"
                  variant="ghost"
                  class="text-destructive"
                  onclick={(e) => {
                    if (!confirm(m.email_asset_delete_confirm({ name: a.name }))) e.preventDefault()
                  }}>{m.graph_delete()}</Button
                >
              </form>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#each ['asset', 'deleteAsset'] as a (a)}
      {#if shownErrorOf(feedback(a))}<ErrorNotice {...shownErrorOf(feedback(a))!} />{/if}
    {/each}
    {#if feedback('deleteAsset')?.ok && feedback('deleteAsset')?.usedBy?.length}
      <p class="text-sm" role="status">{m.email_asset_deleted_used({ names: feedback('deleteAsset')!.usedBy!.join(', ') })}</p>
    {/if}
  </section>

  <!-- Saved sections -->
  <section aria-labelledby="design-sections" class="space-y-3">
    <Heading level={3} as="h2" id="design-sections">{m.email_design_sections()}</Heading>
    <p class="max-w-3xl text-sm text-muted-foreground">{m.email_design_sections_intro()}</p>
    {#if feedback('reapply')?.ok}
      <p class="text-sm" role="status">
        {feedback('reapply')?.updated?.length ? m.email_section_reapplied({ names: feedback('reapply')!.updated!.map((u) => u.name).join(', ') }) : m.email_section_reapplied_none()}
      </p>
    {/if}
    {#if feedback('deleteSection')?.ok && feedback('deleteSection')?.keptIn?.length}
      <p class="text-sm" role="status">{m.email_section_deleted_kept({ names: feedback('deleteSection')!.keptIn!.join(', ') })}</p>
    {/if}
    {#each ['section', 'deleteSection', 'reapply'] as a (a)}
      {#if shownErrorOf(feedback(a))}<ErrorNotice {...shownErrorOf(feedback(a))!} />{/if}
    {/each}
    {#if data.sections.length === 0}
      <p class="text-sm text-muted-foreground">{m.email_design_no_sections()}</p>
    {:else}
      <ul class="space-y-4" data-testid="design-section-list">
        {#each data.sections as s (s.id)}
          <li class="grid gap-4 rounded-lg border border-border p-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div class="overflow-hidden rounded-md border border-border bg-white">
              <iframe title={s.name} sandbox="" srcdoc={sectionDoc(htmlDrafts[s.id] ?? s.html)} class="h-56 w-full border-0"></iframe>
            </div>
            <div class="space-y-2">
              <form method="POST" action="?/section" use:enhance={enhanced('section')} class="space-y-2">
                <input type="hidden" name="id" value={s.id} />
                <Input name="name" value={s.name} disabled={!isAdmin} aria-label={m.coworkers_field_name()} class="text-sm font-medium" />
                <Input name="description" value={s.description ?? ''} disabled={!isAdmin} placeholder={m.email_section_description_placeholder()} class="text-xs" />
                <p class="text-xs text-muted-foreground">
                  {s.slots.length ? m.email_section_slots({ names: s.slots.map((x) => x.label ?? x.name).join(', ') }) : m.email_section_no_slots()}
                  · {s.usedBy.length ? m.email_section_used_by({ names: s.usedBy.map((u) => u.name).join(', ') }) : m.email_section_unused()}
                </p>
                <details open={htmlDrafts[s.id] !== undefined}>
                  <summary class="cursor-pointer text-xs">{m.email_owl_html_source()}</summary>
                  <Textarea
                    name="html"
                    rows={8}
                    spellcheck="false"
                    disabled={!isAdmin}
                    value={htmlDrafts[s.id] ?? s.html}
                    oninput={(e) => (htmlDrafts = { ...htmlDrafts, [s.id]: e.currentTarget.value })}
                    dictation={false}
                    class="mt-1 field-sizing-fixed font-mono"
                  />
                </details>
                {#if isAdmin}
                  <div class="flex flex-wrap gap-2">
                    <Button type="submit" size="xs" disabled={busy === 'section'}>{m.email_section_save_changes()}</Button>
                    <Button type="button" size="xs" variant="outline" onclick={() => {
                      aiFor = aiFor === s.id ? null : s.id
                      aiFeed = []
                      aiError = null
                      aiStatus = ''
                    }} data-testid={`design-section-ai-${s.id}`}>{m.email_ai_open_section()}</Button>
                    <Button type="submit" size="xs" variant="outline" formaction="?/reapply" disabled={s.usedBy.length === 0 || busy === 'reapply'}
                      >{m.email_section_reapply({ count: s.usedBy.length })}</Button
                    >
                    <Button
                      type="submit"
                      size="xs"
                      variant="ghost"
                      class="text-destructive"
                      formaction="?/deleteSection"
                      onclick={(e) => {
                        if (!confirm(m.email_section_delete_confirm({ name: s.name }))) e.preventDefault()
                      }}>{m.graph_delete()}</Button
                    >
                  </div>
                {/if}
              </form>
              {#if aiFor === s.id}
                <div class="space-y-2 rounded-md border border-border p-2">
                  <Textarea rows={2} bind:value={aiInstruction} disabled={aiBusy} placeholder={m.email_section_ai_placeholder()} />
                  <div class="flex flex-wrap gap-2">
                    {#if aiBusy}
                      <Button size="xs" variant="outline" onclick={() => aiAbort?.abort()}>{m.email_ai_stop()}</Button>
                    {:else}
                      <Button size="xs" onclick={() => void runSectionAi(s.id)} disabled={!aiInstruction.trim()}>{m.email_ai_run_edit()}</Button>
                      <Button size="xs" variant="outline" onclick={() => (aiInstruction = m.email_section_ai_restyle_instruction())}>{m.email_section_ai_restyle()}</Button>
                    {/if}
                  </div>
                  <AiStreamFeed lines={aiFeed} busy={aiBusy} status={aiStatus} error={aiError} />
                </div>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>
