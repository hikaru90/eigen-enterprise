<script lang="ts">
  import type { PageProps } from './$types'
  import { untrack } from 'svelte'
  import { deserialize, enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import OwlStudio, { type OwlStudioPreview, type OwlStudioSection } from '$lib/components/email/owl-studio/owl-studio.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { owlDocTexts, serializeOwlDoc, type OwlDoc } from '../../../../../../../lib/core-modules/email/platform/templates/owl/studio'
  import { templateVariables } from '../../../../../../../lib/core-modules/email/platform/templates/variables'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Marketing mail › Emails › one email in the visual builder. The page owns what is saved
   * beside the doc (name, subject, test values) and the compile (the preview API, nothing
   * saved); the builder (OwlStudio) owns the doc and reports every change.
   */
  let { data, form }: PageProps = $props()
  const initial = untrack(() => data.template)
  let name = $state(initial.name)
  let subject = $state(initial.subject)
  let description = $state(initial.description)
  let tags = $state(initial.tags.join(', '))
  let doc = $state<OwlDoc>(initial.doc)
  let sample = $state<Record<string, string>>({ ...initial.sampleVariables })
  let studio = $state<{ recompile: () => Promise<void> } | null>(null)

  const variables = $derived(templateVariables(subject, ...owlDocTexts(doc)))
  /** Only the values of variables the email uses are kept. */
  const sampleValues = $derived(
    Object.fromEntries(
      variables.filter((v) => sample[v.name] !== undefined && sample[v.name] !== '').map((v) => [v.name, sample[v.name]!]),
    ),
  )
  const docJson = $derived(serializeOwlDoc(doc))

  let previewSubject = $state('')
  let previewMissing = $state<string[]>([])
  let previewFailure = $state<ShownError | null>(null)
  let busy = $state<string | null>(null)

  /** The builder's compile: the preview API renders the unsaved doc with the test values. */
  async function compile(next: OwlDoc): Promise<{ ok: true; preview: OwlStudioPreview } | { ok: false; error: string }> {
    const res = await fetch('/api/mail/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template: { name, subject: subject || ' ', format: 'owl', body: serializeOwlDoc(next), textBody: null, layoutId: null },
        variables: sampleValues,
      }),
    })
    const out = (await res.json().catch(() => null)) as
      | { subject?: string; html?: string; missing?: string[]; owl?: Omit<OwlStudioPreview, 'html'> }
      | null
    const failure = shownErrorOf(out)
    if (!res.ok || !out || failure || typeof out.html !== 'string' || !out.owl) {
      previewFailure = failure ?? { error: m.email_preview_failed({ status: res.status }), agent: null }
      return { ok: false, error: previewFailure.error }
    }
    previewFailure = null
    previewSubject = out.subject ?? ''
    previewMissing = out.missing ?? []
    return { ok: true, preview: { html: out.html, ...out.owl } }
  }

  /** Subject and test values are outside the doc: their edits re-render the preview here. */
  let timer: ReturnType<typeof setTimeout> | null = null
  function edited() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void studio?.recompile(), 400)
  }

  /** "Save as section" in the builder: the page's saveSection action (email.section_save). */
  async function saveSection(input: { id?: string; name: string; description: string; html: string }): Promise<{ ok: true; section: OwlStudioSection } | { ok: false; error: string }> {
    const body = new FormData()
    if (input.id) body.append('id', input.id)
    body.append('name', input.name)
    body.append('description', input.description)
    body.append('html', input.html)
    const res = await fetch('?/saveSection', { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } })
    const result = deserialize(await res.text())
    if (result.type === 'success' && result.data && typeof result.data === 'object' && 'section' in result.data) {
      return { ok: true, section: result.data.section as OwlStudioSection }
    }
    const data = result.type === 'failure' ? (result.data as { error?: string } | undefined) : undefined
    return { ok: false, error: data?.error ?? m.email_section_save_failed() }
  }

  const feedback = (action: string) =>
    form && form.action === action ? (form as { ok?: boolean; error?: string; sentTo?: string; status?: string }) : null
  const enhanced = (action: string) => () => {
    busy = action
    return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
      await update({ reset: false })
      busy = null
    }
  }
</script>

<svelte:head><title>{docTitle(name || m.email_owl_emails_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-2 flex flex-wrap items-center justify-between gap-2">
  <a class="text-[13px] text-muted-foreground hover:text-foreground" href={resolve('/m/email/marketing/emails')}
    >{m.email_owl_back()}</a
  >
  <span class="flex items-center gap-3 text-[13px]">
    <a class="text-muted-foreground hover:text-foreground" href={resolve(`/m/email/marketing/emails/${initial.id}/export`)} target="_blank" rel="noopener noreferrer" data-testid="owl-export-open"
      >{m.email_export_open()}</a
    >
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve()d path plus the download query -->
    <a class="text-muted-foreground hover:text-foreground" href={`${resolve(`/m/email/marketing/emails/${initial.id}/export`)}?download=1`} data-testid="owl-export-download"
      >{m.email_export_download()}</a
    >
  </span>
</div>

<form method="POST" action="?/save" class="mt-3" use:enhance={enhanced('save')} data-testid="owl-email-editor">
  <input type="hidden" name="body" value={docJson} />
  <input type="hidden" name="sampleVariables" value={JSON.stringify(sampleValues)} />
  <div class="grid gap-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] @3xl:items-end">
    <div class="grid gap-1.5">
      <Label for="owl-name">{m.coworkers_field_name()}</Label>
      <Input id="owl-name" name="name" bind:value={name} required />
    </div>
    <div class="grid gap-1.5">
      <Label for="owl-subject">{m.email_subject()}</Label>
      <Input id="owl-subject" name="subject" bind:value={subject} oninput={edited} required data-testid="owl-subject" />
    </div>
    {#if data.email.isAdmin}
      <div class="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy === 'save'} data-testid="owl-save">{m.graph_save()}</Button>
        <Button type="submit" formaction="?/test" variant="outline" disabled={busy === 'test'} data-testid="owl-test"
          >{m.email_template_save_test()}</Button
        >
        <Button
          type="submit"
          formaction="?/delete"
          variant="ghost"
          class="text-destructive"
          onclick={(e) => {
            if (!confirm(m.email_template_delete_confirm({ name }))) e.preventDefault()
          }}>{m.graph_delete()}</Button
        >
      </div>
    {/if}
  </div>

  <div class="mt-3 grid gap-3 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
    <div class="grid gap-1.5">
      <Label for="owl-description">{m.email_template_description()}</Label>
      <Input id="owl-description" name="description" bind:value={description} placeholder={m.email_template_description_placeholder()} data-testid="owl-description" />
    </div>
    <div class="grid gap-1.5">
      <Label for="owl-tags">{m.email_template_tags()}</Label>
      <Input id="owl-tags" name="tags" bind:value={tags} placeholder={m.email_template_tags_placeholder()} data-testid="owl-tags" />
    </div>
  </div>

  <div class="mt-2 min-h-5 text-sm">
    {#if feedback('save')?.ok}<p role="status" data-testid="owl-saved">{m.email_saved()}</p>{/if}
    {#if feedback('test')?.ok}
      <p role="status" data-testid="owl-test-sent">
        {feedback('test')?.status === 'suppressed'
          ? m.email_template_test_suppressed({ to: feedback('test')?.sentTo ?? '' })
          : m.email_setup_sent_to({ to: feedback('test')?.sentTo ?? '' })}
      </p>
    {/if}
    {#each ['save', 'test'] as a (a)}
      {@const shown = shownErrorOf(feedback(a))}
      {#if shown}<ErrorNotice {...shown} />{/if}
    {/each}
  </div>
</form>

<details class="mt-3 rounded-lg border border-border px-4 py-3" data-testid="owl-test-values">
  <summary class="cursor-pointer text-sm font-medium">{m.email_owl_test_values()}</summary>
  {#if variables.length === 0}
    <p class="mt-2 text-sm text-muted-foreground">{m.email_template_no_variables()}</p>
  {:else}
    <p class="mt-1 text-xs text-muted-foreground">{m.email_owl_test_values_hint()}</p>
    <div class="mt-3 grid gap-2 sm:grid-cols-2 @3xl:grid-cols-3">
      {#each variables as v (v.name)}
        <label class="grid gap-1 text-xs">
          <span><code class="font-mono">{v.name}</code> {v.required ? '' : m.email_template_optional()}</span>
          <Input bind:value={sample[v.name]} oninput={edited} data-testid={`owl-var-${v.name}`} />
        </label>
      {/each}
    </div>
  {/if}
</details>

{#if data.email.isAdmin}
  <details class="mt-3 rounded-lg border border-border px-4 py-3" data-testid="owl-send-to">
    <summary class="cursor-pointer text-sm font-medium">{m.email_owl_send_to_title()}</summary>
    <p class="mt-1 text-xs text-muted-foreground">{m.email_owl_send_to_hint()}</p>
    <form method="POST" action="?/sendTo" use:enhance={enhanced('sendTo')} class="mt-3 grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
      <label class="grid gap-1 text-xs"><span>{m.email_owl_send_to_address()}</span><Input name="to" type="email" required data-testid="owl-send-to-address" /></label>
      <label class="grid gap-1 text-xs"><span>{m.email_owl_send_to_first()}</span><Input name="firstName" /></label>
      <label class="grid gap-1 text-xs"><span>{m.email_owl_send_to_last()}</span><Input name="lastName" /></label>
      <Button type="submit" variant="outline" disabled={busy === 'sendTo'} data-testid="owl-send-to-button">{m.email_owl_send_to_button()}</Button>
    </form>
    {#if feedback('sendTo')?.ok}
      <p class="mt-2 text-sm" role="status">
        {feedback('sendTo')?.status === 'suppressed'
          ? m.email_template_test_suppressed({ to: feedback('sendTo')?.sentTo ?? '' })
          : m.email_setup_sent_to({ to: feedback('sendTo')?.sentTo ?? '' })}
      </p>
    {/if}
    {#if shownErrorOf(feedback('sendTo'))}<ErrorNotice {...shownErrorOf(feedback('sendTo'))!} class="mt-2" />{/if}
  </details>
{/if}

<div class="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
  <p class="min-w-0 truncate" data-testid="owl-preview-subject">
    <span class="text-muted-foreground">{m.email_template_subject_colon()}</span>
    {previewSubject}
  </p>
  {#if previewMissing.length > 0}
    <p class="text-xs text-muted-foreground" data-testid="owl-preview-missing">
      {m.email_needs_value({ names: previewMissing.join(', ') })}
    </p>
  {/if}
</div>
{#if previewFailure}
  <ErrorNotice {...previewFailure} attempted={m.email_template_preview_attempted()} class="mt-2" />
{/if}

<div class="mt-3">
  <OwlStudio
    bind:this={studio}
    doc={initial.doc}
    library={data.library}
    saved={data.saved}
    assets={data.assets}
    brandTokens={data.brandTokens}
    canEdit={data.email.isAdmin}
    aiEndpoint={`/m/email/marketing/emails/${initial.id}/ai`}
    {name}
    {subject}
    {description}
    {compile}
    onchange={(next) => (doc = next)}
    onsubject={(next) => {
      subject = next
      edited()
    }}
    {saveSection}
  />
</div>
