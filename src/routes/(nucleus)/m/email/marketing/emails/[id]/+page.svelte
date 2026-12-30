<script lang="ts">
  import type { PageProps } from './$types'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Monitor from '@lucide/svelte/icons/monitor'
  import Redo2 from '@lucide/svelte/icons/redo-2'
  import Smartphone from '@lucide/svelte/icons/smartphone'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import Undo2 from '@lucide/svelte/icons/undo-2'
  import { Portal } from 'bits-ui'
  import { onMount, tick, untrack } from 'svelte'
  import { deserialize } from '$app/forms'
  import { beforeNavigate, goto, replaceState } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import OwlStudio, { type OwlDevice, type OwlStudioPreview } from '$lib/components/email/owl-studio/owl-studio.svelte'
  import type { OwlStudioSection } from '$lib/components/email/owl-studio/section-library.svelte'
  import SendSheet from '$lib/components/email/send-sheet.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import * as Item from '$lib/components/ui/item'
  import * as Popover from '$lib/components/ui/popover'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { Text } from '$lib/components/ui/typography'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import type { OwlIssue } from '../../../../../../../lib/core-modules/email/platform/templates/owl/format'
  import { owlDocTexts, serializeOwlDoc, type OwlDoc } from '../../../../../../../lib/core-modules/email/platform/templates/owl/studio'
  import { shellBackdropBackgroundColor, shellCanvasBackgroundColor } from '../../../../../../../lib/core-modules/email/platform/templates/owl/studio-client'
  import { templateVariables } from '../../../../../../../lib/core-modules/email/platform/templates/variables'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * One email in the editor, over the whole window. The page owns what stands beside the email (name, subject,
   * purpose, tags, test values), saves everything by itself, and sends; the editor (OwlStudio) owns the email. An
   * email people get as it is now (a flow, a planned send, a list's confirmation mail) is saved only on "Save".
   */
  let { data }: PageProps = $props()
  const initial = untrack(() => data.template)
  const canEdit = $derived(data.email.isAdmin)
  const live = $derived(data.use.live)

  let name = $state(initial.name)
  let subject = $state(initial.subject)
  let description = $state(initial.description)
  let tags = $state(initial.tags.join(', '))
  let doc = $state.raw<OwlDoc>(initial.doc)
  let sample = $state<Record<string, string>>({ ...initial.sampleVariables })

  let studio = $state<ReturnType<typeof OwlStudio> | null>(null)
  let device = $state<OwlDevice>('desktop')
  let history = $state({ undo: false, redo: false })
  let issues = $state.raw<OwlIssue[]>([])
  let html = $state('')
  let missing = $state<string[]>([])

  const variables = $derived(templateVariables(subject, ...owlDocTexts(doc)))
  /** Only the values of variables the email uses are kept. */
  const sampleValues = $derived(Object.fromEntries(variables.filter((v) => sample[v.name]).map((v) => [v.name, sample[v.name]!])))
  const sender = $derived(data.senders.find((s) => s.isDefault) ?? data.senders[0] ?? null)
  const errors = $derived(issues.filter((i) => i.severity === 'error').length)

  // ─── rendering ──────────────────────────────────────────────────────────────

  /** The editor's render: the preview API renders the unsaved email with the test values. */
  async function compile(next: OwlDoc): Promise<{ ok: true; preview: OwlStudioPreview } | { ok: false; error: string }> {
    let res: Response
    try {
      res = await fetch('/api/mail/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template: { name, subject: subject || ' ', format: 'owl', body: serializeOwlDoc(next), textBody: null, layoutId: null },
          variables: sampleValues,
        }),
      })
    } catch {
      return { ok: false, error: m.email_offline() }
    }
    const out = (await res.json().catch(() => null)) as { html?: string; missing?: string[]; owl?: Omit<OwlStudioPreview, 'html'> } | null
    const failure = shownErrorOf(out)
    if (!res.ok || !out || failure || typeof out.html !== 'string' || !out.owl) return { ok: false, error: failure?.error ?? m.email_preview_failed({ status: res.status }) }
    html = out.html
    missing = out.missing ?? []
    return { ok: true, preview: { html: out.html, ...out.owl } }
  }
  let renderTimer: ReturnType<typeof setTimeout> | null = null
  /** The subject and the test values are beside the email: their edits render it again here. */
  function edited() {
    if (renderTimer) clearTimeout(renderTimer)
    renderTimer = setTimeout(() => void studio?.recompile(), 400)
    changed()
  }

  // ─── saving ─────────────────────────────────────────────────────────────────

  type Saved = 'saved' | 'waiting' | 'saving' | 'failed'
  let saveState = $state<Saved>('saved')
  let problem = $state<ShownError | null>(null)
  let notice = $state('')
  const fields = () => ({
    name,
    subject,
    description,
    tags,
    body: serializeOwlDoc(doc),
    sampleVariables: JSON.stringify(sampleValues),
  })
  const same = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).every((k) => a[k] === b[k])
  let kept = untrack(fields)
  /** The editor gave elements ids the saved email does not have yet: the check before sending points at them. */
  let unsavedIds = false
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const dirty = () => canEdit && !same(fields(), kept)

  function changed() {
    if (!canEdit) return
    notice = ''
    saveState = 'waiting'
    if (saveTimer) clearTimeout(saveTimer)
    if (!live) saveTimer = setTimeout(() => void save(), 1200)
  }

  /** One of the page's form actions, answered without leaving the page. */
  async function post(action: string, values: Record<string, string>): Promise<{ ok: true; data: Record<string, unknown>; location?: string } | { ok: false; error: ShownError }> {
    const body = new FormData()
    for (const [k, v] of Object.entries(values)) body.append(k, v)
    try {
      const res = await fetch(`${resolve(`/m/email/marketing/emails/${initial.id}`)}?/${action}`, { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } })
      const result = deserialize(await res.text())
      if (result.type === 'success') return { ok: true, data: result.data ?? {} }
      if (result.type === 'redirect') return { ok: true, data: {}, location: result.location }
      const told = result.type === 'failure' ? shownErrorOf(result.data) : null
      return { ok: false, error: told ?? { error: m.email_save_failed(), agent: null } }
    } catch {
      return { ok: false, error: { error: m.email_offline(), agent: null } }
    }
  }

  let running: Promise<boolean> | null = null
  /** Saves what is on screen; what is typed meanwhile is saved right after. True when everything is kept. */
  function save(): Promise<boolean> {
    if (saveTimer) clearTimeout(saveTimer)
    running ??= run().finally(() => (running = null))
    return running
  }
  async function run(): Promise<boolean> {
    while (dirty()) {
      const now = fields()
      saveState = 'saving'
      const out = await post('save', now)
      if (!out.ok) {
        // Nothing typed is lost: it stays on screen, and "Try again" saves it.
        saveState = 'failed'
        problem = out.error
        return false
      }
      kept = now
      unsavedIds = false
    }
    problem = null
    saveState = 'saved'
    return true
  }
  async function saveAll(): Promise<boolean> {
    studio?.finishTyping()
    await tick()
    return save()
  }

  let leaving = $state<string | null>(null)
  let leave = false
  beforeNavigate((nav) => {
    if (leave) return
    studio?.finishTyping()
    if (!dirty()) return
    nav.cancel()
    if (nav.willUnload || !nav.to) return
    const url = nav.to.url
    const go = url.origin === location.origin ? url.pathname + url.search + url.hash : url.href
    if (live) {
      leaving = go
      return
    }
    void save().then(async (ok) => {
      if (ok) await depart(go)
      else leaving = go
    })
  })
  async function depart(url: string) {
    leave = true
    leaving = null
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- where the person was already going
    await goto(url)
  }

  // ─── sending ────────────────────────────────────────────────────────────────

  let busy = $state<'test' | 'sendTo' | 'send' | 'delete' | null>(null)
  let sheet = $state(false)
  const sentTo = (out: Record<string, unknown>) =>
    out.status === 'suppressed' ? m.email_template_test_suppressed({ to: String(out.sentTo ?? '') }) : m.email_setup_sent_to({ to: String(out.sentTo ?? '') })

  async function test() {
    busy = 'test'
    notice = ''
    studio?.finishTyping()
    await tick()
    // The test is the saved email, so this saves it first; an email people get says so on the button.
    const out = await post('test', fields())
    if (out.ok) {
      kept = fields()
      saveState = 'saved'
      problem = null
      notice = sentTo(out.data)
    } else problem = out.error
    busy = null
  }
  let toAddress = $state('')
  let toFirst = $state('')
  let toLast = $state('')
  async function sendTo() {
    busy = 'sendTo'
    notice = ''
    if (await saveAll()) {
      const out = await post('sendTo', { to: toAddress, firstName: toFirst, lastName: toLast })
      if (out.ok) notice = sentTo(out.data)
      else problem = out.error
    }
    busy = null
  }
  async function openSend() {
    busy = 'send'
    if (unsavedIds) kept = { ...kept, body: '' }
    if (await saveAll()) sheet = true
    busy = null
  }

  let deleting = $state(false)
  async function remove() {
    busy = 'delete'
    const out = await post('delete', {})
    busy = null
    if (!out.ok) {
      deleting = false
      problem = out.error
      return
    }
    await depart(resolve('/m/email/marketing/emails'))
  }

  /** "Save as my section" (email.section_save). */
  async function saveSection(input: { id?: string; name: string; description: string; html: string }): Promise<{ ok: true; section: OwlStudioSection } | { ok: false; error: string }> {
    const out = await post('saveSection', { ...(input.id ? { id: input.id } : {}), name: input.name, description: input.description, html: input.html })
    if (!out.ok) return { ok: false, error: out.error.error }
    return 'section' in out.data ? { ok: true, section: out.data.section as OwlStudioSection } : { ok: false, error: m.email_section_save_failed() }
  }

  // ─── subject ideas ──────────────────────────────────────────────────────────

  type Idea = { subject: string; preheader: string }
  let ideasOpen = $state(false)
  let ideas = $state.raw<Idea[] | null>(null)
  let ideasFailure = $state<string | null>(null)
  async function askIdeas() {
    ideas = null
    ideasFailure = null
    studio?.finishTyping()
    await tick()
    try {
      const res = await fetch(`${resolve(`/m/email/marketing/emails/${initial.id}`)}/ai/subjects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc: serializeOwlDoc(doc), name, subject, description }),
      })
      const out = (await res.json().catch(() => null)) as { ideas?: Idea[]; message?: string } | null
      const told = shownErrorOf(out)
      if (!res.ok || !out?.ideas) ideasFailure = told?.error ?? out?.message ?? m.email_ai_failed({ status: res.status })
      else ideas = out.ideas
    } catch {
      ideasFailure = m.email_offline()
    }
  }
  function take(idea: Idea) {
    subject = idea.subject
    studio?.setPreheader(idea.preheader)
    ideasOpen = false
    edited()
  }

  const deviceTabs = [
    { id: 'desktop' as const, label: m.email_owl_desktop(), icon: Monitor },
    { id: 'mobile' as const, label: m.email_device_phone(), icon: Smartphone },
  ]
  const COLOURS = ['surface', 'muted', 'primary', 'accent'] as const
  const container = $derived(shellCanvasBackgroundColor(doc.shell) ?? '')
  const backdrop = $derived(shellBackdropBackgroundColor(doc.shell) ?? '')
  const issueRows = $derived(issues.map((issue, i) => ({ issue, key: `${issue.code}-${i}` })))

  /** From the start page's "Write the email": the words and pictures it was asked with. */
  const ask = untrack(() => (data.email.isAdmin ? (page.state.writeEmail ?? null) : null))
  onMount(() => {
    // Once only: coming back to this page does not write it again.
    if (ask) replaceState('', { ...page.state, writeEmail: undefined })
    return () => {
      if (renderTimer) clearTimeout(renderTimer)
      if (saveTimer) clearTimeout(saveTimer)
    }
  })
</script>

<svelte:head><title>{docTitle(name || m.email_owl_emails_title(), m.wish_area_email())}</title></svelte:head>

{#snippet inbox()}
  <div class="flex flex-col rounded-2xl bg-card px-4 shadow-(--field-shadow)">
    <div class="flex min-h-11 items-center gap-1 border-b border-border">
      <Text size="small" tone="muted" class="w-16 shrink-0">{m.email_inbox_from()}</Text>
      {#if sender}<Text truncate class="px-2">{sender.name || data.companyName ? `${sender.name || data.companyName} <${sender.address}>` : sender.address}</Text>
      {:else}<Text truncate tone="muted" class="px-2">{m.email_inbox_no_sender()}</Text>{/if}
    </div>
    <div class="flex min-h-11 items-center gap-1 border-b border-border">
      <label for="owl-subject" class="type-small w-16 shrink-0 text-muted-foreground">{m.email_subject()}</label>
      <Input id="owl-subject" bind:value={subject} oninput={edited} readonly={!canEdit} dictation={false} containerClass="flex-1" class="px-2 font-medium shadow-none" data-testid="owl-subject" />
      {#if canEdit}
        <Popover.Root bind:open={ideasOpen} onOpenChange={(open) => open && void askIdeas()}>
          <Popover.Trigger>
            {#snippet child({ props })}<Button {...props} variant="ghost" size="xs" data-testid="owl-subject-ideas"><Sparkles />{m.email_ideas()}</Button>{/snippet}
          </Popover.Trigger>
          <Popover.Content align="end" class="w-96" data-testid="owl-subject-list">
            {#if ideasFailure}
              <Text as="p" size="small" tone="destructive" role="alert">{ideasFailure}</Text>
              <Button variant="outline" size="xs" class="self-start" onclick={() => void askIdeas()}>{m.email_try_again()}</Button>
            {:else if ideas}
              {#each ideas as idea (idea.subject)}
                <Item.Root size="xs">
                  {#snippet child({ props })}
                    <button {...props} type="button" onclick={() => take(idea)}>
                      <Item.Content class="text-left">
                        <Item.Title>{idea.subject}</Item.Title>
                        <Item.Description>{idea.preheader}</Item.Description>
                      </Item.Content>
                    </button>
                  {/snippet}
                </Item.Root>
              {/each}
            {:else}
              {#each [0, 1, 2] as i (i)}
                <div class="flex flex-col gap-1.5 px-2.5 py-2"><Skeleton class="h-4 w-3/4" /><Skeleton class="h-4 w-full" /></div>
              {/each}
            {/if}
          </Popover.Content>
        </Popover.Root>
      {/if}
    </div>
    <div class="flex min-h-11 items-center gap-1">
      <label for="owl-preheader" class="type-small w-16 shrink-0 text-muted-foreground">{m.email_inbox_preview()}</label>
      <Input
        id="owl-preheader"
        value={doc.preheader ?? ''}
        oninput={(e) => studio?.setPreheader(e.currentTarget.value)}
        readonly={!canEdit}
        dictation={false}
        placeholder={m.email_owl_preheader_help()}
        containerClass="flex-1"
        class="px-2 shadow-none"
        data-testid="owl-preheader"
      />
    </div>
  </div>
{/snippet}

{#snippet fold(title: string, content: import('svelte').Snippet, testid: string, open = false)}
  <details class="border-t border-border py-3" {open} data-testid={testid}>
    <summary class="type-label cursor-pointer">{title}</summary>
    <div class="flex flex-col gap-3 pt-3 pb-1">{@render content()}</div>
  </details>
{/snippet}

{#snippet about()}
  <label class="flex flex-col gap-1.5">
    <Text size="small" tone="muted">{m.email_template_description()}</Text>
    <Input bind:value={description} oninput={changed} readonly={!canEdit} placeholder={m.email_template_description_placeholder()} data-testid="owl-description" />
  </label>
  <label class="flex flex-col gap-1.5">
    <Text size="small" tone="muted">{m.email_template_tags()}</Text>
    <Input bind:value={tags} oninput={changed} readonly={!canEdit} dictation={false} list="owl-tag-names" placeholder={m.email_template_tags_placeholder()} data-testid="owl-tags" />
  </label>
  <datalist id="owl-tag-names">{#each data.tags as tag (tag)}<option value={tag}></option>{/each}</datalist>
{/snippet}

{#snippet values()}
  <Text as="p" size="small" tone="muted">{variables.length === 0 ? m.email_template_no_variables() : m.email_owl_test_values_hint()}</Text>
  {#each variables as v (v.name)}
    <label class="flex flex-col gap-1.5">
      <Text size="mono" tone="muted">{v.name}{v.required ? '' : ` ${m.email_template_optional()}`}</Text>
      <Input bind:value={sample[v.name]} oninput={edited} dictation={false} data-testid={`owl-var-${v.name}`} />
    </label>
  {/each}
{/snippet}

{#snippet oneAddress()}
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault()
      void sendTo()
    }}
  >
    <Text as="p" size="small" tone="muted">{m.email_send_one_hint()}</Text>
    <label class="flex flex-col gap-1.5">
      <Text size="small" tone="muted">{m.email_owl_send_to_address()}</Text>
      <Input bind:value={toAddress} type="email" required data-testid="owl-send-to-address" />
    </label>
    <div class="flex items-center gap-2">
      <Input bind:value={toFirst} dictation={false} class="min-w-0 flex-1" placeholder={m.email_owl_send_to_first()} aria-label={m.email_owl_send_to_first()} />
      <Input bind:value={toLast} dictation={false} class="min-w-0 flex-1" placeholder={m.email_owl_send_to_last()} aria-label={m.email_owl_send_to_last()} />
    </div>
    <Button type="submit" variant="outline" class="self-start" disabled={busy !== null} data-testid="owl-send-to-button">{m.email_owl_send_to_button()}</Button>
  </form>
{/snippet}

{#snippet surfaces()}
  {#each [{ id: 'container' as const, label: m.email_owl_container(), colour: container }, { id: 'backdrop' as const, label: m.email_owl_backdrop(), colour: backdrop }] as s (s.id)}
    <Item.Root size="xs" variant="outline">
      {#snippet child({ props })}
        <button {...props} type="button" onclick={() => studio?.selectSurface(s.id)} data-testid={`owl-surface-${s.id}`}>
          <Item.Media><span class="size-5 rounded-md shadow-(--field-shadow)" style:background-color={s.colour}></span></Item.Media>
          <Item.Content class="text-left"><Item.Title>{s.label}</Item.Title></Item.Content>
          <Text size="mono" tone="muted">{s.colour}</Text>
        </button>
      {/snippet}
    </Item.Root>
  {/each}
{/snippet}

{#snippet problems()}
  <ul class="flex flex-col gap-1" data-testid="owl-issues">
    {#each issueRows as { issue, key } (key)}
      <li>
        <Item.Root size="xs">
          {#snippet child({ props })}
            <button {...props} type="button" disabled={!issue.owlId} onclick={() => studio?.show({ owlId: issue.owlId ?? null })}>
              <Item.Content class="text-left">
                <Item.Description class={issue.severity === 'error' ? 'text-destructive' : ''}>{issue.message}</Item.Description>
              </Item.Content>
            </button>
          {/snippet}
        </Item.Root>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet asFile()}
  <div class="flex flex-wrap items-center gap-2">
    <Button variant="outline" href={`/m/email/marketing/emails/${initial.id}/export`} target="_blank" rel="noopener noreferrer" data-testid="owl-export-open">{m.email_export_open()}</Button>
    <Button variant="outline" href={`/m/email/marketing/emails/${initial.id}/export?download=1`} data-testid="owl-export-download">{m.email_export_download()}</Button>
  </div>
{/snippet}

{#snippet email()}
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-2">
      <Text size="small" tone="muted">{m.email_panel_email()}</Text>
      <Text as="p">{canEdit ? m.email_panel_hint() : m.email_panel_read_only()}</Text>
      {#if missing.length > 0}<Text as="p" size="small" tone="muted" data-testid="owl-preview-missing">{m.email_needs_value({ names: missing.join(', ') })}</Text>{/if}
    </div>
    <div class="flex flex-col items-start gap-3">
      <Text size="small" tone="muted">{m.email_panel_colours()}</Text>
      <div class="flex flex-wrap items-center gap-2.5" aria-hidden="true">
        {#each COLOURS as c (c)}<span class="size-(--control-h) rounded-(--button-radius) shadow-(--field-shadow)" style:background-color={data.brandTokens[c]}></span>{/each}
      </div>
      <Text as="p" size="small" tone="muted">{m.email_panel_colours_hint()}</Text>
      <Button variant="outline" href="/m/email/marketing/design">{m.email_panel_open_design()}</Button>
    </div>
    <div class="flex flex-col border-b border-border">
      {@render fold(m.email_panel_about(), about, 'owl-about')}
      {@render fold(m.email_owl_test_values(), values, 'owl-test-values')}
      {#if canEdit}
        {@render fold(m.email_owl_send_to_title(), oneAddress, 'owl-send-to')}
        {@render fold(m.email_panel_surfaces(), surfaces, 'owl-surfaces')}
      {/if}
      {#if issues.length > 0}
        {@render fold(errors > 0 ? (errors === 1 ? m.email_owl_errors_one({ count: errors }) : m.email_owl_errors_other({ count: errors })) : issues.length === 1 ? m.email_owl_warnings_one({ count: issues.length }) : m.email_owl_warnings_other({ count: issues.length }), problems, 'owl-issues-toggle')}
      {/if}
      {@render fold(m.email_panel_file(), asFile, 'owl-export')}
    </div>
    {#if canEdit}
      <Button variant="ghost" class="self-start text-destructive" onclick={() => (deleting = true)} data-testid="owl-delete"><Trash2 />{m.email_panel_delete()}</Button>
    {/if}
  </div>
{/snippet}

<!-- Over the whole window: the app keeps running underneath, and "back" is where it was. -->
<Portal>
  <div class="frame-night fixed inset-0 z-40 flex flex-col p-2 text-foreground" data-testid="owl-email-editor">
    <div class="@container relative flex min-h-0 flex-1 flex-col overflow-clip rounded-xl bg-background">
      <header class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-3 @3xl:px-4">
        <div class="flex min-w-0 flex-1 items-center gap-2 @3xl:flex-initial">
          <Button variant="ghost" size="icon" href="/m/email/marketing/emails" aria-label={m.email_editor_back()} title={m.email_editor_back()} data-testid="owl-back"><ArrowLeft /></Button>
          <Input
            bind:value={name}
            oninput={changed}
            readonly={!canEdit}
            dictation={false}
            aria-label={m.coworkers_field_name()}
            class="field-sizing-content w-auto max-w-full min-w-0 bg-transparent px-1.5 font-medium shadow-none hover:bg-card focus-visible:bg-card"
            data-testid="owl-name"
          />
        </div>
        <!-- On a phone these are the second line. -->
        <div class="order-last flex w-full items-center gap-2 @3xl:contents">
          {#if canEdit}
            <span class="order-1 ml-auto flex shrink-0 items-center gap-2 @3xl:order-none @3xl:ml-0 @3xl:flex-1" role="status" data-state={saveState} data-testid="owl-saved">
              {#if saveState === 'failed'}
                <Text size="small" tone="destructive">{m.email_state_failed()}</Text>
                <Button variant="outline" size="xs" onclick={() => void save()}>{m.email_try_again()}</Button>
              {:else if notice}<Text size="small" tone="muted" data-testid="owl-test-sent">{notice}</Text>
              {:else if saveState === 'saved'}<Text size="small" tone="muted">{m.email_state_saved()}</Text>
              {:else if live && saveState === 'waiting'}
                <Button size="xs" onclick={() => void saveAll()} data-testid="owl-save">{m.email_state_save()}</Button>
              {:else}<Text size="small" tone="muted">{m.email_state_saving()}</Text>{/if}
            </span>
          {:else}<span class="hidden @3xl:block @3xl:flex-1"></span>{/if}
          <div class="flex items-center gap-1">
            {#if canEdit}
              <Button variant="ghost" size="icon" disabled={!history.undo} aria-label={m.email_undo()} title={m.email_undo()} onclick={() => studio?.undo()} data-testid="owl-undo"><Undo2 /></Button>
              <Button variant="ghost" size="icon" disabled={!history.redo} aria-label={m.email_redo()} title={m.email_redo()} onclick={() => studio?.redo()} data-testid="owl-redo"><Redo2 /></Button>
            {/if}
            <PillTabs class="mx-1" tabs={deviceTabs} current={device} role="group" label={m.email_owl_device()} onselect={(next) => (device = next)} tabTestId={(id) => `owl-device-${id}`} />
          </div>
        </div>
        {#if canEdit}
          <div class="flex items-center gap-2">
            <Button variant="outline" disabled={busy !== null} onclick={() => void test()} data-testid="owl-test">{busy === 'test' ? m.email_test_busy() : live && saveState === 'waiting' ? m.email_template_save_test() : m.email_test()}</Button>
            <Button disabled={busy !== null} onclick={() => void openSend()} data-testid="owl-send">{m.email_send()}</Button>
          </div>
        {/if}
      </header>
      {#if live && canEdit}
        <Text as="p" size="small" class="border-b border-border px-4 py-2" data-testid="owl-live">{data.use.state === 'flow' ? m.email_live_flow() : data.use.state === 'confirmation' ? m.email_live_confirmation() : m.email_live_send()}</Text>
      {/if}
      {#if problem}
        <div class="border-b border-border px-4 py-3" data-testid="owl-problem"><ErrorNotice {...problem} attempted={m.email_save_attempted()} /></div>
      {/if}
      <OwlStudio
        bind:this={studio}
        bind:device
        bind:history
        bind:issues
        doc={initial.doc}
        startWith={ask}
        library={data.library}
        saved={data.saved}
        assets={data.assets}
        grounds={data.grounds}
        look={data.look}
        brandTokens={data.brandTokens}
        {canEdit}
        aiEndpoint={canEdit ? `/m/email/marketing/emails/${initial.id}/ai` : null}
        {name}
        {subject}
        {description}
        {compile}
        onchange={(next, by) => {
          const clean = !dirty()
          doc = next
          if (by === 'person') changed()
          else if (clean) {
            kept = fields()
            unsavedIds = true
          }
        }}
        ontyping={() => {
          notice = ''
          saveState = 'waiting'
        }}
        onsubject={(next) => {
          // An email named after the words it was asked with takes its subject as its name.
          if (ask && name === initial.name) name = next
          subject = next
          edited()
        }}
        {saveSection}
        {inbox}
        {email}
      />
    </div>
  </div>
</Portal>

{#if sheet}
  <SendSheet
    templateId={initial.id}
    lists={data.lists}
    senders={data.senders}
    companyName={data.companyName}
    {subject}
    preheader={doc.preheader ?? ''}
    {html}
    onshow={(at) => {
      sheet = false
      studio?.show(at)
    }}
    onclose={() => (sheet = false)}
  />
{/if}

<AlertDialog.Root bind:open={deleting}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.email_delete_title({ name })}</AlertDialog.Title>
      <AlertDialog.Description>{m.email_delete_text()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.graph_cancel()}</AlertDialog.Cancel>
      <Button variant="destructive" disabled={busy !== null} onclick={() => void remove()} data-testid="owl-delete-confirm">{m.graph_delete()}</Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root open={leaving !== null} onOpenChange={(open) => !open && (leaving = null)}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.email_leave_title()}</AlertDialog.Title>
      <AlertDialog.Description>{live ? m.email_leave_live() : m.email_leave_failed()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <Button variant="outline" onclick={() => leaving && void depart(leaving)} data-testid="owl-leave">{m.email_leave_without()}</Button>
      <Button
        onclick={async () => {
          const go = leaving
          if (go && (await save())) await depart(go)
          else leaving = null
        }}
        data-testid="owl-leave-save">{m.email_leave_save()}</Button
      >
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
