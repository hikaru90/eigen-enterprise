<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- skill links are resolve() plus a query string, a source is a web address */
  import type { PageProps } from './$types'
  import type { SubmitFunction } from '@sveltejs/kit'
  import BookOpenText from '@lucide/svelte/icons/book-open-text'
  import Link from '@lucide/svelte/icons/link'
  import Plus from '@lucide/svelte/icons/plus'
  import { applyAction, enhance } from '$app/forms'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import * as Empty from '$lib/components/ui/empty'
  import { Field, FieldContent, FieldDescription, FieldLabel } from '$lib/components/ui/field'
  import { Input } from '$lib/components/ui/input'
  import * as Item from '$lib/components/ui/item'
  import { Switch } from '$lib/components/ui/switch'
  import { Textarea } from '$lib/components/ui/textarea'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { SkillItem, SkillVersionItem } from '$lib/kernel/skill-tools'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale } from '$lib/paraglide/runtime'
  import { docTitle } from '$lib/shell/title'
  import { SKILL_LIMITS, type SkillWriter } from '$lib/skills/skill'

  /**
   * Settings → Skills: yours, the company's, and for owner and admins what colleagues suggest. One opens with
   * its whole text (?skill=<id>); a text from the AI or from outside is switched on there, after reading it.
   * What the co-workers learned from finished jobs stands here too: they work by it before anybody has read it.
   */
  let { data }: PageProps = $props()

  type Failure = NonNullable<ReturnType<typeof shownErrorOf>>

  const base = resolve('/settings/skills')
  const hrefOf = (id: string) => `${base}?skill=${id}`
  const when = (iso: string) => new Date(iso).toLocaleDateString(getLocale(), { dateStyle: 'medium' })
  const sourceName = (url: string) => (URL.canParse(url) ? `${new URL(url).hostname}${new URL(url).pathname}`.replace(/\/$/, '') : url)
  const learnedBy = (s: SkillItem) => (s.writtenBy === 'person' ? m.settings_skills_learned_edited() : m.settings_skills_learned_by())
  const WRITER: Record<SkillWriter, () => string> = {
    person: () => m.settings_skills_by_person(),
    assistant: () => m.settings_skills_by_assistant(),
    link: () => m.settings_skills_by_link(),
    coworker: () => m.settings_skills_by_coworker(),
  }
  const aboutVersion = (v: SkillVersionItem) => [WRITER[v.writtenBy](), m.settings_skills_version_until({ when: when(v.replacedAt) })].join(' · ')
  const about = (s: SkillItem) =>
    [
      s.mine ? null : s.learned ? learnedBy(s) : s.author ? m.settings_skills_from({ name: s.author }) : m.settings_skills_from_hidden(),
      s.sourceUrl ? sourceName(s.sourceUrl) : null,
      m.settings_skills_changed({ when: when(s.updatedAt) }),
    ]
      .filter(Boolean)
      .join(' · ')

  const suggestedByOthers = (s: SkillItem) => s.audience === 'proposed' && !s.mine
  const groups = $derived(
    [
      { title: m.settings_skills_suggested(), entries: data.skills.filter(suggestedByOthers) },
      { title: m.settings_skills_learned(), body: m.settings_skills_learned_body(), entries: data.skills.filter((s) => s.learned) },
      { title: m.settings_skills_mine(), entries: data.skills.filter((s) => s.mine && s.audience !== 'company') },
      { title: m.settings_skills_company(), entries: data.skills.filter((s) => s.audience === 'company' && !s.learned) },
    ].filter((g) => g.entries.length > 0),
  )

  let busy = $state(false)
  let failure = $state.raw<Failure | null>(null)
  let rowFailure = $state.raw<Failure | null>(null)

  // The opened one: the address holds it, so a link from the chat or the bell leads here too.
  const opened = $derived(data.opened)
  let closing = $state<string | null>(null)
  const reading = $derived(opened !== null && closing !== opened.item.id)
  /** Files of the last import that were not taken, shown where its text is read. */
  let leftOut = $state.raw<{ id: string; files: string[] } | null>(null)

  function stopReading() {
    failure = null
    closing = opened?.item.id ?? null
  }
  /** Only once it has faded: nothing jumps on the way out. */
  function readingClosed(isOpen: boolean) {
    if (isOpen || closing === null) return
    closing = null
    if (opened) void goto(base, { noScroll: true, keepFocus: true, replaceState: true })
  }

  // Typed words are bound, so a save that failed or was cancelled keeps them.
  const blank = () => ({ name: '', when: '', instructions: '', always: false })
  let form = $state<'write' | 'edit' | 'import' | 'delete' | null>(null)
  let typed = $state(blank())
  let draft = blank()
  let source = $state('')
  /** The imported text names no title or use: the person fills it in. */
  let incomplete = $state(false)

  function startWrite() {
    failure = null
    typed = draft
    form = 'write'
  }
  function startImport() {
    failure = null
    form = 'import'
  }
  function startEdit() {
    if (!opened) return
    failure = null
    typed = { name: opened.item.name, when: opened.item.whenToUse, instructions: opened.raw, always: opened.item.alwaysUse }
    form = 'edit'
  }
  function closeForm() {
    if (form === 'write') draft = { ...typed }
    failure = null
    form = null
  }

  type Done = { id: string | null; leftOut: string[] }
  /** Runs a dialog's form: `done` when it worked, else it says why there and keeps everything typed. */
  const send =
    (done: (out: Done) => Promise<void> | void): SubmitFunction =>
    () => {
      busy = true
      failure = null
      return async ({ result, update }) => {
        if (result.type === 'success') {
          await update({ reset: false })
          await done(result.data as Done)
        } else if (result.type === 'failure') {
          failure = shownErrorOf(result.data as never)
          incomplete = incomplete || result.data?.incomplete === true
        } else await applyAction(result)
        busy = false
      }
    }

  const written = send(() => {
    if (form === 'write') draft = blank()
    form = null
  })
  const imported = send(async (out) => {
    source = ''
    typed = blank()
    incomplete = false
    leftOut = out.id && out.leftOut.length > 0 ? { id: out.id, files: out.leftOut } : null
    if (out.id) await goto(hrefOf(out.id), { noScroll: true })
    form = null
  })
  const decided = send(() => stopReading())
  const restored = send(async (out) => {
    if (out.id) await goto(hrefOf(out.id), { noScroll: true, keepFocus: true })
  })
  const removed = send(async () => {
    await goto(base, { noScroll: true, replaceState: true })
    form = null
  })

  /** A row's switch: what it cannot do is said above the list. */
  const switched: SubmitFunction = () => {
    rowFailure = null
    return async ({ result, update }) => {
      if (result.type === 'failure') rowFailure = shownErrorOf(result.data as never)
      else if (result.type === 'success') await update({ reset: false })
      else await applyAction(result)
    }
  }
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_skills(), m.settings_title())}</title>
</svelte:head>

{#snippet row(item: SkillItem)}
  <Item.Root variant="outline" class="relative" data-testid="skill-row">
    <Item.Content>
      <Item.Title>
        <!-- The whole row opens it; the switch lies above. -->
        <a href={hrefOf(item.id)} data-sveltekit-noscroll class="after:absolute after:inset-0" aria-label={m.settings_skills_open({ name: item.name })}>{item.name}</a>
        {#if item.alwaysUse}<Badge variant="secondary">{m.settings_skills_always()}</Badge>{/if}
        {#if item.coworkersOnly}<Badge variant="outline" dot="wait">{m.settings_skills_coworkers_only()}</Badge>{/if}
        {#if item.audience === 'proposed' && item.mine}<Badge variant="outline" dot="wait">{m.settings_skills_is_suggested()}</Badge>{/if}
      </Item.Title>
      <Item.Description>{item.whenToUse}</Item.Description>
      <Item.Description>{about(item)}</Item.Description>
    </Item.Content>
    <Item.Actions class="relative">
      {#if (item.review && item.mayChange) || suggestedByOthers(item)}
        <Button variant="outline" href={hrefOf(item.id)} data-sveltekit-noscroll data-testid="skill-read">{m.settings_skills_unread()}</Button>
      {:else}
        <form id="skill-switch-{item.id}" method="POST" action="?/enable" use:enhance={switched} class="flex items-center">
          <input type="hidden" name="skill_id" value={item.id} />
          <input type="hidden" name="enabled" value={String(!item.enabled)} />
          <Switch
            type="submit"
            bind:checked={() => item.enabled, () => {}}
            disabled={!item.mayChange}
            aria-label={m.settings_skills_on({ name: item.name })}
            data-testid="skill-switch"
          />
        </form>
      {/if}
    </Item.Actions>
  </Item.Root>
{/snippet}

<div class="flex min-w-0 flex-col gap-6" data-testid="skills-settings">
  <SettingsHeader title={m.settings_section_skills()} description={m.settings_skills_lead()} testid="skills-settings-header" />
  {#if data.gone}<Text as="p" tone="muted" role="status" data-testid="skill-gone">{m.settings_skills_gone()}</Text>{/if}
  {#if rowFailure}<ErrorNotice error={rowFailure.error} agent={rowFailure.agent} testid="skills-error" />{/if}

  <div class="flex flex-wrap items-center gap-2">
    <Button onclick={startImport} data-testid="skill-import"><Link />{m.settings_skills_import()}</Button>
    <Button variant="outline" onclick={startWrite} data-testid="skill-write"><Plus />{m.settings_skills_write()}</Button>
  </div>

  {#if data.skills.length === 0}
    <Empty.Root data-testid="skills-empty">
      <Empty.Header>
        <Empty.Media variant="icon"><BookOpenText /></Empty.Media>
        <Empty.Title>{m.settings_skills_empty_title()}</Empty.Title>
        <Empty.Description>{m.settings_skills_empty_body()}</Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {:else}
    {#each groups as group (group.title)}
      <section class="flex min-w-0 flex-col gap-3" data-testid="skills-group">
        <div class="flex min-w-0 flex-col gap-1">
          <Heading level={2}>{group.title}</Heading>
          {#if group.body}<Text as="p" tone="muted">{group.body}</Text>{/if}
        </div>
        <Item.Group>
          {#each group.entries as item (item.id)}{@render row(item)}{/each}
        </Item.Group>
      </section>
    {/each}
  {/if}
</div>

{#snippet problem()}
  {#if failure}<ErrorNotice error={failure.error} agent={failure.agent} testid="skill-dialog-error" />{/if}
{/snippet}

{#snippet buttons(label: string, working: string)}
  <Dialog.Footer>
    <Button variant="ghost" onclick={closeForm}>{m.settings_skills_cancel()}</Button>
    <Button type="submit" disabled={busy} data-testid="skill-save">{busy ? working : label}</Button>
  </Dialog.Footer>
{/snippet}

{#snippet nameAndWhen()}
  <Field>
    <FieldLabel for="skill-name">{m.settings_skills_name()}</FieldLabel>
    <Input id="skill-name" name="name" bind:value={typed.name} required maxlength={SKILL_LIMITS.name} autocomplete="off" placeholder={m.settings_skills_name_placeholder()} />
  </Field>
  <Field>
    <FieldLabel for="skill-when">{m.settings_skills_when()}</FieldLabel>
    <Textarea id="skill-when" name="when_to_use" bind:value={typed.when} required maxlength={SKILL_LIMITS.whenToUse} placeholder={m.settings_skills_when_placeholder()} />
    <FieldDescription>{m.settings_skills_when_hint()}</FieldDescription>
  </Field>
{/snippet}

{#snippet choice(tool: string, fields: Record<string, string>, label: string, variant: 'default' | 'outline', testid: string)}
  <form method="POST" action="?/{tool}" use:enhance={decided}>
    <input type="hidden" name="skill_id" value={opened?.item.id ?? ''} />
    <input type="hidden" name="read_version" value={opened?.item.updatedAt ?? ''} />
    {#each Object.entries(fields) as [name, value] (name)}<input type="hidden" {name} {value} />{/each}
    <Button type="submit" {variant} disabled={busy} data-testid={testid}>{label}</Button>
  </form>
{/snippet}

<Dialog.Root bind:open={() => reading && form === null, (on) => { if (!on) stopReading() }} onOpenChangeComplete={readingClosed}>
  <Dialog.Content class="max-w-2xl" data-testid="skill-dialog">
    {#if opened}
      {@const item = opened.item}
      {@const earlier = opened.earlier}
      <Dialog.Header>
        <Dialog.Title>{earlier?.name ?? item.name}</Dialog.Title>
        <Dialog.Description>{earlier ? aboutVersion(earlier) : about(item)}</Dialog.Description>
      </Dialog.Header>
      {@render problem()}
      {#if earlier}
        <div class="squircle bg-muted p-4" data-testid="skill-earlier-note"><Text as="p">{m.settings_skills_earlier_note()}</Text></div>
      {:else if item.review}
        <div class="squircle bg-muted p-4" data-testid="skill-review-note">
          <Text as="p"
            >{!item.coworkersOnly ? m.settings_skills_review_note() : item.mayChange ? m.settings_skills_learned_note() : m.settings_skills_learned_note_member()}</Text
          >
        </div>
      {/if}
      <section class="flex min-w-0 flex-col gap-2">
        <Heading level={3}>{m.settings_skills_when()}</Heading>
        <Text as="p">{earlier?.whenToUse ?? item.whenToUse}</Text>
      </section>
      <section class="flex min-w-0 flex-col gap-2">
        <Heading level={3}>{m.settings_skills_text()}</Heading>
        <!-- As written, not rendered: Markdown would hide a comment from its reader and not from the AI. -->
        <div class="squircle bg-muted p-4 wrap-anywhere whitespace-pre-wrap" data-testid="skill-text"><Text as="div" size="small">{opened.instructions}</Text></div>
        {#each opened.files as file (file.path)}
          <details class="squircle min-w-0 bg-muted p-4" data-testid="skill-file">
            <summary class="cursor-pointer wrap-anywhere"><Text>{file.path}</Text></summary>
            <div class="mt-3 wrap-anywhere whitespace-pre-wrap"><Text as="div" size="small">{file.text}</Text></div>
          </details>
        {/each}
        {#if leftOut?.id === item.id}<Text as="p" size="small" tone="muted" data-testid="skill-left-out">{m.settings_skills_left_out({ files: leftOut.files.join(', ') })}</Text>{/if}
        {#if item.sourceUrl}
          <Text as="p" size="small" tone="muted" class="wrap-anywhere">
            <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" class="underline underline-offset-4">{m.settings_skills_source({ source: sourceName(item.sourceUrl) })}</a>
          </Text>
        {/if}
        {#if item.license}<Text as="p" size="small" tone="muted">{m.settings_skills_license({ license: item.license })}</Text>{/if}
      </section>
      {#if !earlier && opened.versions.length > 0}
        <section class="flex min-w-0 flex-col gap-2" data-testid="skill-versions">
          <Heading level={3}>{m.settings_skills_versions()}</Heading>
          <Item.Group>
            {#each opened.versions as v (v.version)}
              <Item.Root variant="muted" size="sm" class="relative">
                <Item.Content>
                  <Item.Title>
                    <a href="{hrefOf(item.id)}&version={v.version}" data-sveltekit-noscroll class="after:absolute after:inset-0">{m.settings_skills_version({ version: v.version })}</a>
                  </Item.Title>
                  <Item.Description>{aboutVersion(v)}</Item.Description>
                </Item.Content>
              </Item.Root>
            {/each}
          </Item.Group>
        </section>
      {/if}
      {#if earlier}
        <Dialog.Footer>
          <Button variant="outline" href={hrefOf(item.id)} data-sveltekit-noscroll data-testid="skill-back">{m.settings_skills_version_back()}</Button>
          {#if item.mayChange}
            <form method="POST" action="?/restore" use:enhance={restored}>
              <input type="hidden" name="skill_id" value={item.id} />
              <input type="hidden" name="version" value={earlier.version} />
              <Button type="submit" disabled={busy} data-testid="skill-restore">{m.settings_skills_restore()}</Button>
            </form>
          {/if}
        </Dialog.Footer>
      {:else if item.mayChange}
        <Dialog.Footer>
          {#if suggestedByOthers(item)}
            {@render choice('share', { audience: 'private' }, m.settings_skills_give_back(), 'outline', 'skill-give-back')}
            {#if item.enabled}{@render choice('share', { audience: 'company' }, m.settings_skills_share_company(), 'default', 'skill-share')}{/if}
          {:else}
            <Button variant="ghost" onclick={() => (form = 'delete')} data-testid="skill-delete">{m.settings_skills_delete()}</Button>
            <Button variant="outline" onclick={startEdit} data-testid="skill-edit">{m.settings_skills_edit()}</Button>
            {#if item.coworkersOnly}
              {@render choice('enable', { enabled: 'false' }, m.settings_skills_switch_off(), 'outline', 'skill-switch-off')}
            {:else if item.learned}
              <!-- The company's from the start: nobody to give it back to. -->
            {:else if item.audience === 'company'}
              {@render choice('share', { audience: 'private' }, m.settings_skills_stop_sharing(), 'outline', 'skill-unshare')}
            {:else if item.audience === 'proposed'}
              {@render choice('share', { audience: 'private' }, m.settings_skills_suggest_undo(), 'outline', 'skill-unshare')}
            {:else if item.enabled}
              {@render choice('share', { audience: data.admin ? 'company' : 'proposed' }, data.admin ? m.settings_skills_share_company() : m.settings_skills_suggest(), 'outline', 'skill-share')}
            {/if}
            {#if !item.enabled}{@render choice('enable', { enabled: 'true' }, m.settings_skills_switch_on(), 'default', 'skill-switch-on')}{/if}
          {/if}
        </Dialog.Footer>
      {/if}
    {/if}
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={() => form === 'write' || form === 'edit', (on) => { if (!on) closeForm() }}>
  <Dialog.Content class="max-w-2xl" data-testid="skill-form-dialog">
    <Dialog.Header>
      <Dialog.Title>{form === 'edit' ? m.settings_skills_edit_title() : m.settings_skills_add_title()}</Dialog.Title>
    </Dialog.Header>
    <form method="POST" action={form === 'edit' ? '?/update' : '?/create'} class="grid gap-4" use:enhance={written}>
      {@render problem()}
      {#if form === 'edit'}<input type="hidden" name="skill_id" value={opened?.item.id ?? ''} />{/if}
      {@render nameAndWhen()}
      <Field>
        <FieldLabel for="skill-instructions">{m.settings_skills_instructions()}</FieldLabel>
        <Textarea id="skill-instructions" name="instructions" bind:value={typed.instructions} required maxlength={SKILL_LIMITS.instructions} class="min-h-40" placeholder={m.settings_skills_instructions_placeholder()} />
      </Field>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel for="skill-always">{m.settings_skills_always_label()}</FieldLabel>
          <FieldDescription>{m.settings_skills_always_hint()}</FieldDescription>
        </FieldContent>
        <Switch id="skill-always" name="always_use" bind:checked={typed.always} />
      </Field>
      {@render buttons(m.settings_skills_save(), m.settings_skills_saving())}
    </form>
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={() => form === 'import', (on) => { if (!on) closeForm() }}>
  <Dialog.Content data-testid="skill-import-dialog">
    <Dialog.Header>
      <Dialog.Title>{m.settings_skills_import_title()}</Dialog.Title>
      <Dialog.Description>{m.settings_skills_import_body()}</Dialog.Description>
    </Dialog.Header>
    <form method="POST" action="?/import" class="grid gap-4" use:enhance={imported}>
      {@render problem()}
      <Field>
        <FieldLabel for="skill-source">{m.settings_skills_import_source()}</FieldLabel>
        <Textarea id="skill-source" name="source" bind:value={source} required maxlength={SKILL_LIMITS.instructions} dictation={false} class="max-h-64" placeholder={m.settings_skills_import_source_placeholder()} />
        <FieldDescription>{m.settings_skills_import_source_hint()}</FieldDescription>
      </Field>
      {#if incomplete}{@render nameAndWhen()}{/if}
      {@render buttons(m.settings_skills_add(), m.settings_skills_adding())}
    </form>
  </Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={() => form === 'delete', (on) => { if (!on) closeForm() }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.settings_skills_delete_title({ name: opened?.item.name ?? '' })}</AlertDialog.Title>
      <AlertDialog.Description>{opened?.item.learned ? m.settings_skills_delete_body_learned() : opened?.item.audience === 'company' ? m.settings_skills_delete_body_company() : m.settings_skills_delete_body()}</AlertDialog.Description>
    </AlertDialog.Header>
    {@render problem()}
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.settings_skills_cancel()}</AlertDialog.Cancel>
      <form method="POST" action="?/remove" use:enhance={removed}>
        <input type="hidden" name="skill_id" value={opened?.item.id ?? ''} />
        <Button type="submit" variant="destructive" disabled={busy} data-testid="skill-delete-confirm">{m.settings_skills_delete()}</Button>
      </form>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
