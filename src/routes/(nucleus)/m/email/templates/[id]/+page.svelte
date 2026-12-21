<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { onMount, untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import DictationField from '$lib/voice/dictation-field.svelte'
  import { templateVariables } from '../../../../../../lib/core-modules/email/platform/templates/variables'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const initial = untrack(() => data.template)
  let name = $state(initial.name)
  let subject = $state(initial.subject)
  let layoutId = $state(initial.layoutId ?? '')
  let format = $state<string>(initial.format)
  let body = $state(initial.body)
  let textBody = $state(initial.textBody ?? '')
  let textBodyEl = $state<HTMLTextAreaElement | null>(null)
  let sample = $state<Record<string, string>>({ ...initial.sampleVariables })

  const layout = $derived(data.layouts.find((l) => l.id === layoutId) ?? null)
  const variables = $derived(templateVariables(subject, body, textBody, layout?.body ?? ''))
  /** Only the values of variables the template uses are kept. */
  const sampleJson = $derived(
    JSON.stringify(
      Object.fromEntries(
        variables
          .filter((v) => sample[v.name] !== undefined && sample[v.name] !== '')
          .map((v) => [v.name, sample[v.name]!]),
      ),
    ),
  )

  type Preview = {
    subject?: string
    html?: string
    text?: string
    missing?: string[]
    problems?: string[]
    error?: string
    agent?: unknown
  }
  let preview = $state<Preview>({})
  const previewError = $derived(shownErrorOf(preview))
  let view = $state<'html' | 'text'>('html')
  let busy = $state<string | null>(null)
  let timer: ReturnType<typeof setTimeout> | null = null

  /** Only the newest request may paint the preview (a slow earlier one must not overwrite it). */
  let seq = 0
  async function refreshPreview() {
    const mine = ++seq
    const res = await fetch('/api/mail/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template: {
          name,
          subject,
          format,
          body,
          textBody: textBody || null,
          layoutId: layoutId || null,
        },
        variables: JSON.parse(sampleJson) as Record<string, string>,
      }),
    })
    const next =
      ((await res
        .json()
        .catch(() => ({ error: m.email_preview_failed({ status: res.status }) }))) as Preview) ?? {}
    if (mine === seq) preview = next
  }

  /** Debounced: every edit re-renders the preview half a second after typing stops. */
  function edited() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void refreshPreview(), 400)
  }

  function pickLayout(id: string) {
    layoutId = id
    const l = data.layouts.find((x) => x.id === id)
    if (l) format = l.format
    edited()
  }

  onMount(() => {
    void refreshPreview()
  })

  const feedback = (action: string) =>
    form && form.action === action
      ? (form as {
          ok?: boolean
          error?: string
          sentTo?: string
          status?: string
          problems?: string[]
        })
      : null
  const enhanced = (action: string) => () => {
    busy = action
    return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
      await update({ reset: false })
      busy = null
    }
  }

  const apiExample = $derived(
    `curl -X POST ${data.endpoint} \\\n` +
      `  -H "Authorization: Bearer $EE_API_KEY" \\\n` +
      `  -H "Content-Type: application/json" \\\n` +
      `  -d '${JSON.stringify({ to: 'someone@example.com', templateId: data.template.id, variables: JSON.parse(sampleJson) })}'`,
  )
  const inputClass =
    'rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring/60'
</script>

<svelte:head><title>{docTitle(m.email_templates_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a
    class="type-body text-muted-foreground hover:text-foreground"
    href={resolve('/m/email/templates')}>{m.email_template_back()}</a
  >
</div>

<form
  method="POST"
  action="?/save"
  class="mt-3"
  use:enhance={enhanced('save')}
  data-testid="template-editor"
>
  <input type="hidden" name="format" value={format} />
  <input type="hidden" name="sampleVariables" value={sampleJson} />
  <div class="grid gap-8 @7xl:grid-cols-2">
    <div class="flex min-w-0 flex-col gap-4">
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="grid gap-1.5">
          <Label for="tpl-name">{m.coworkers_field_name()}</Label>
          <Input id="tpl-name" name="name" bind:value={name} required />
        </div>
        <div class="grid gap-1.5">
          <Label for="tpl-layout">{m.email_layout()}</Label>
          <select
            id="tpl-layout"
            name="layoutId"
            value={layoutId}
            onchange={(e) => pickLayout(e.currentTarget.value)}
            class="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
          >
            <option value="">{m.email_template_no_layout()}</option>
            {#each data.layouts as l (l.id)}<option value={l.id}
                >{l.name} ({l.format.toUpperCase()})</option
              >{/each}
          </select>
        </div>
      </div>
      <div class="grid gap-1.5">
        <Label for="tpl-subject">{m.email_subject()}</Label>
        <Input
          id="tpl-subject"
          name="subject"
          bind:value={subject}
          oninput={edited}
          required
          data-testid="tpl-subject"
        />
      </div>
      <div class="grid gap-1.5">
        <div class="flex items-center justify-between gap-3">
          <Label for="tpl-body">{m.email_template_body({ format: format.toUpperCase() })}</Label>
          {#if !layout}
            <select
              aria-label={m.email_format()}
              value={format}
              onchange={(e) => {
                format = e.currentTarget.value
                edited()
              }}
              class="h-7 rounded-md border border-input bg-transparent px-2 text-xs"
            >
              <option value="mjml">MJML</option>
              <option value="html">HTML</option>
            </select>
          {/if}
        </div>
        <textarea
          id="tpl-body"
          name="body"
          rows="18"
          class={inputClass}
          bind:value={body}
          oninput={edited}
          spellcheck="false"
          data-testid="tpl-body"></textarea>
        <p class="text-xs text-muted-foreground">
          {#if format === 'mjml'}
            <a
              class="underline underline-offset-4"
              href="https://documentation.mjml.io/"
              target="_blank"
              rel="noopener noreferrer">MJML</a
            >
            {layout ? m.email_template_mjml_hint_layout() : m.email_template_mjml_hint()}
          {:else}
            {m.email_template_html_hint()}
          {/if}
          {m.email_template_use()} <code class="font-mono">{'{{ name }}'}</code> {m.email_template_for_value()}
          <code class="font-mono">{'{{ name | "fallback" }}'}</code>
          {m.email_template_for_optional()} <code class="font-mono">{'{{ brand.primary }}'}</code> {m.email_template_for_brand()}
        </p>
      </div>
      <details class="rounded-md border border-border px-3 py-2">
        <summary class="cursor-pointer text-sm">{m.email_template_text_version()}</summary>
        <!-- the plain-text version is prose: it takes dictation (the HTML/MJML source does not) -->
        <DictationField
          field={textBodyEl}
          kind="textarea"
          testid="tpl-text-body-voice"
          class="mt-2"
        >
          <textarea
            bind:this={textBodyEl}
            name="textBody"
            rows="5"
            class="w-full {inputClass} pr-10"
            bind:value={textBody}
            oninput={edited}
            placeholder={m.email_template_text_placeholder()}></textarea>
        </DictationField>
      </details>

      <section
        aria-labelledby="vars-heading"
        class="rounded-lg border border-border px-4 py-3"
        data-testid="tpl-variables"
      >
        <Heading level={3} id="vars-heading">{m.email_template_variables()}</Heading>
        {#if variables.length === 0}
          <p class="mt-1 text-sm text-muted-foreground">{m.email_template_no_variables()}</p>
        {:else}
          <p class="mt-1 text-xs text-muted-foreground">
            {m.email_template_sample_hint()}
          </p>
          <div class="mt-3 grid gap-2 sm:grid-cols-2">
            {#each variables as v (v.name)}
              <label class="grid gap-1 text-xs">
                <span><code class="font-mono">{v.name}</code> {v.required ? '' : m.email_template_optional()}</span
                >
                <Input
                  bind:value={sample[v.name]}
                  oninput={edited}
                  data-testid={`tpl-var-${v.name}`}
                />
              </label>
            {/each}
          </div>
        {/if}
      </section>

      {#if data.email.isAdmin}
        <div class="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy === 'save'} data-testid="tpl-save">{m.graph_save()}</Button>
          <Button
            type="submit"
            formaction="?/test"
            variant="outline"
            disabled={busy === 'test'}
            data-testid="tpl-test">{m.email_template_save_test()}</Button
          >
          <Button
            type="submit"
            formaction="?/delete"
            variant="ghost"
            class="ml-auto text-destructive"
            onclick={(e) => {
              if (!confirm(m.email_template_delete_confirm({ name })))
                e.preventDefault()
            }}>{m.graph_delete()}</Button
          >
        </div>
        {#if feedback('save')?.ok}<p class="text-sm" role="status" data-testid="tpl-saved">
            {m.email_saved()}
          </p>{/if}
        {#if feedback('test')?.ok}
          <p class="text-sm" role="status" data-testid="tpl-test-sent">
            {feedback('test')?.status === 'suppressed'
              ? m.email_template_test_suppressed({ to: feedback('test')?.sentTo ?? '' })
              : m.email_setup_sent_to({ to: feedback('test')?.sentTo ?? '' })}
          </p>
        {/if}
        {#each ['save', 'test'] as a (a)}
          {@const shown = shownErrorOf(feedback(a))}
          {#if shown}
            <ErrorNotice {...shown}>
              {#each feedback(a)?.problems ?? [] as p (p)}<p class="font-mono text-xs text-red-600 dark:text-destructive">
                  {p}
                </p>{/each}
            </ErrorNotice>
          {/if}
        {/each}
      {/if}
    </div>

    <div class="flex min-w-0 flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <Heading level={3}>{m.email_preview()}</Heading>
        <div class="inline-flex gap-0.5 rounded-full bg-muted p-0.5 type-body">
          <Button
            variant="ghost"
            size="xs"
            class="{view === 'html' ? 'surface-light font-medium' : 'font-normal text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent'}"
            onclick={() => (view = 'html')}>HTML</Button
          >
          <Button
            variant="ghost"
            size="xs"
            class="{view === 'text' ? 'surface-light font-medium' : 'font-normal text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent'}"
            onclick={() => (view = 'text')}>{m.email_log_text()}</Button
          >
        </div>
      </div>
      {#if previewError}
        <ErrorNotice {...previewError} attempted={m.email_template_preview_attempted()} />
      {:else}
        <p class="truncate text-sm" data-testid="tpl-preview-subject">
          <span class="text-muted-foreground">{m.email_template_subject_colon()}</span>
          {preview.subject ?? ''}
        </p>
        {#if preview.missing && preview.missing.length > 0}
          <p class="text-xs text-muted-foreground" data-testid="tpl-preview-missing">
            {m.email_needs_value({ names: preview.missing.join(', ') })}
          </p>
        {/if}
        {#each preview.problems ?? [] as p (p)}<p class="font-mono text-xs text-destructive">
            {p}
          </p>{/each}
        {#if view === 'html'}
          <iframe
            title={m.email_template_preview_title()}
            class="h-[36rem] w-full rounded-lg border border-border bg-white"
            sandbox=""
            srcdoc={preview.html ?? ''}
            data-testid="tpl-preview"
          ></iframe>
        {:else}
          <pre
            class="h-[36rem] overflow-auto rounded-lg border border-border px-4 py-3 text-xs whitespace-pre-wrap">{preview.text ??
              ''}</pre>
        {/if}
      {/if}

      <details class="rounded-lg border border-border px-4 py-3">
        <summary class="cursor-pointer text-sm font-medium"
          >{m.email_template_send_from_app()}</summary
        >
        <div class="relative mt-3">
          <pre
            class="overflow-x-auto rounded-md bg-muted px-3 py-2 pr-10 font-mono text-xs leading-relaxed"
            data-testid="tpl-api-example">{apiExample}</pre>
          <div class="absolute top-1.5 right-1.5">
            <CopyButton value={apiExample} label={m.email_api_copy_example()} />
          </div>
        </div>
        <p class="mt-2 text-xs text-muted-foreground">
          {m.email_template_id()} <code class="font-mono">{data.template.id}</code>{m.email_template_id_after()} <a class="underline underline-offset-4" href={resolve('/m/email/api')}>{m.email_api_doc_title()}</a>.
        </p>
      </details>
    </div>
  </div>
</form>
