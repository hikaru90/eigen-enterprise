<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { onMount, untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import BrandTokens from '$lib/components/email/brand-tokens.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const initial = untrack(() => data.layout)
  let name = $state(initial.name)
  let format = $state<string>(initial.format)
  let body = $state(initial.body)
  let preview = $state<{
    html?: string
    problems?: string[]
    missing?: string[]
    error?: string
    agent?: unknown
  }>({})
  const previewError = $derived(shownErrorOf(preview))
  let busy = $state(false)
  let timer: ReturnType<typeof setTimeout> | null = null

  /** Only the newest request may paint the preview (a slow earlier one must not overwrite it). */
  let seq = 0
  async function refreshPreview() {
    const mine = ++seq
    const res = await fetch('/api/mail/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ layout: { format, body } }),
    })
    const next = (await res
      .json()
      .catch(() => ({ error: m.email_preview_failed({ status: res.status }) }))) as typeof preview
    if (mine === seq) preview = next
  }
  function edited() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void refreshPreview(), 400)
  }
  onMount(() => {
    void refreshPreview()
  })
  const feedback = (action: string) =>
    form && form.action === action ? (form as { ok?: boolean; error?: string }) : null
  const saveError = $derived(shownErrorOf(feedback('save')) ?? shownErrorOf(feedback('delete')))
</script>

<svelte:head><title>{docTitle(m.email_layouts_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a
    class="type-body text-muted-foreground hover:text-foreground"
    href={resolve('/m/email/layouts')}>{m.email_layout_back()}</a
  >
</div>

<form
  method="POST"
  action="?/save"
  class="mt-3 grid gap-8 @7xl:grid-cols-2"
  data-testid="layout-editor"
  use:enhance={() => {
    busy = true
    return async ({ update }) => {
      await update({ reset: false })
      busy = false
    }
  }}
>
  <div class="flex min-w-0 flex-col gap-4">
    <div class="grid gap-3 sm:grid-cols-[1fr_auto]">
      <div class="grid gap-1.5">
        <Label for="layout-name">{m.coworkers_field_name()}</Label>
        <Input id="layout-name" name="name" bind:value={name} required />
      </div>
      <div class="grid gap-1.5">
        <Label for="layout-format">{m.email_format()}</Label>
        <select
          id="layout-format"
          name="format"
          value={format}
          onchange={(e) => {
            format = e.currentTarget.value
            edited()
          }}
          class="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
        >
          <option value="mjml">MJML</option>
          <option value="html">HTML</option>
        </select>
      </div>
    </div>
    <div class="grid gap-1.5">
      <Label for="layout-body">{m.email_source()}</Label>
      <textarea
        id="layout-body"
        name="body"
        rows="24"
        spellcheck="false"
        class="rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        bind:value={body}
        oninput={edited}
        data-testid="layout-body"></textarea>
      <p class="text-xs text-muted-foreground">
        {m.email_layout_put()} <code class="font-mono">{'{{ content }}'}</code> {m.email_layout_put_after()}
      </p>
    </div>
    {#if data.usedBy.length > 0}
      <p class="text-xs text-muted-foreground">
        {m.email_layout_used_by()} {#each data.usedBy as t, i (t.id)}{i > 0 ? ', ' : ''}<a
            class="underline underline-offset-4"
            href={resolve(`/m/email/templates/${t.id}`)}>{t.name}</a
          >{/each}.
      </p>
    {/if}
    {#if data.email.isAdmin}
      <div class="flex items-center gap-2">
        <Button type="submit" disabled={busy} data-testid="layout-save">{m.graph_save()}</Button>
        <Button
          type="submit"
          formaction="?/delete"
          variant="ghost"
          class="ml-auto text-destructive"
          onclick={(e) => {
            if (!confirm(m.email_layout_delete_confirm({ name }))) e.preventDefault()
          }}>{m.graph_delete()}</Button
        >
      </div>
      {#if feedback('save')?.ok}<p class="text-sm" role="status" data-testid="layout-saved">
          {m.email_saved()}
        </p>{/if}
      {#if saveError}
        <ErrorNotice {...saveError} />
      {/if}
    {/if}
  </div>

  <div class="flex min-w-0 flex-col gap-4">
    <Heading level={3}>{m.email_preview()}</Heading>
    {#if previewError}<ErrorNotice
        {...previewError}
        attempted={m.email_layout_preview_attempted()}
      />{/if}
    {#each preview.problems ?? [] as p (p)}<p class="font-mono text-xs text-destructive">
        {p}
      </p>{/each}
    {#if preview.missing && preview.missing.length > 0}<p class="text-xs text-muted-foreground">
        {m.email_needs_value({ names: preview.missing.join(', ') })}
      </p>{/if}
    <iframe
      title={m.email_layout_preview_title()}
      class="h-[32rem] w-full rounded-lg border border-border bg-white"
      sandbox=""
      srcdoc={preview.html ?? ''}
      data-testid="layout-preview"
    ></iframe>
    <BrandTokens brand={data.brand} />
  </div>
</form>
