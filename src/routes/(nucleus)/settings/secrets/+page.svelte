<script lang="ts">
  import type { PageProps } from './$types'
  import Check from '@lucide/svelte/icons/check'
  import Copy from '@lucide/svelte/icons/copy'
  import Eye from '@lucide/svelte/icons/eye'
  import KeySquare from '@lucide/svelte/icons/key-square'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Plus from '@lucide/svelte/icons/plus'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import UserPlus from '@lucide/svelte/icons/user-plus'
  import type { SubmitFunction } from '@sveltejs/kit'
  import { applyAction, deserialize, enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import * as Dialog from '$lib/components/ui/dialog'
  import * as Empty from '$lib/components/ui/empty'
  import { Field, FieldDescription, FieldLabel, FieldSeparator } from '$lib/components/ui/field'
  import { Input } from '$lib/components/ui/input'
  import * as Item from '$lib/components/ui/item'
  import { Textarea } from '$lib/components/ui/textarea'
  import { Heading, Text } from '$lib/components/ui/typography'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { KeptSecret } from '$lib/kernel/secret-tools'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale } from '$lib/paraglide/runtime'
  import { secretKindName } from '$lib/secrets/kind-names'
  import { secretSlug } from '$lib/secrets/slug'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings → Passwords and keys: what you can use, adding one, saying whose login it is and where,
   * sharing and deleting it. Your own values
   * (owner and admins: every one) show and copy on a click; a page load never carries one.
   */
  let { data, form }: PageProps = $props()

  type Failure = NonNullable<ReturnType<typeof shownErrorOf>>
  type Open = { what: 'add' } | { what: 'show' | 'edit' | 'share' | 'delete'; entry: KeptSecret }

  const error = $derived(shownErrorOf(form))
  const nameOf = (s: KeptSecret) => s.label ?? s.slug ?? s.location ?? secretKindName(s.kind)
  const when = (iso: string) => new Date(iso).toLocaleDateString(getLocale(), { dateStyle: 'medium' })
  const names = (people: readonly { name: string }[]) => people.map((p) => p.name).join(', ')
  /** Kind, account, place and who, then when: whatever of it is known and not already the row's name. */
  const about = (s: KeptSecret) =>
    [
      secretKindName(s.kind),
      s.username,
      s.location,
      s.access === 'own' ? null : s.owner ? m.settings_secrets_owner({ name: s.owner.name }) : m.settings_secrets_owner_hidden(),
      s.sharedWith.length > 0 ? m.settings_secrets_shared_with({ names: names(s.sharedWith) }) : null,
      s.lastUsedAt ? m.settings_secrets_used({ when: when(s.lastUsedAt) }) : m.settings_secrets_kept({ when: when(s.createdAt) }),
    ]
      .filter((part) => part && part !== nameOf(s))
      .join(' · ')

  const groups = $derived(
    [
      { title: m.settings_secrets_mine(), entries: data.secrets.filter((s) => s.access === 'own') },
      { title: m.settings_secrets_shared(), entries: data.secrets.filter((s) => s.access === 'shared') },
      { title: m.settings_secrets_others(), entries: data.secrets.filter((s) => s.access === 'admin') },
    ].filter((g) => g.entries.length > 0),
  )
  /** Only your own: the list needs no heading. */
  const titled = $derived(groups.some((g) => g.entries[0]!.access !== 'own'))

  // What a dialog shows outlives its closing, so nothing jumps while it fades.
  let shown = $state.raw<Open | null>(null)
  let open = $state<Open['what'] | null>(null)
  let busy = $state(false)
  let failure = $state.raw<Failure | null>(null)
  let copied = $state<string | null>(null)
  /** The value on show, only while its dialog is open. */
  let value = $state('')
  let rowFailure = $state.raw<Failure | null>(null)

  // Bound, so a save that failed keeps what was typed.
  const blank = () => ({ label: '', username: '', location: '', slug: '', description: '', secret: '' })
  let typed = $state(blank())
  let sharing = $state<string[]>([])

  const entry = $derived(shown && 'entry' in shown ? shown.entry : null)
  const sharedNow = $derived(entry?.sharedWith.map((p) => p.id) ?? [])

  function start(next: Open) {
    failure = null
    shown = next
    open = next.what
    if (next.what === 'edit') {
      const { label, username, location, slug, description } = next.entry
      typed = { label: label ?? '', username: username ?? '', location: location ?? '', slug: slug ?? '', description: description ?? '', secret: '' }
    }
    if (next.what === 'share') sharing = next.entry.sharedWith.map((p) => p.id)
  }

  /** Add starts where a cancelled or failed one was left. */
  let draft = blank()
  function startAdd() {
    typed = draft
    start({ what: 'add' })
  }

  function closed() {
    if (shown?.what === 'add') draft = { ...typed }
    open = null
    value = ''
  }

  /** Runs a dialog's form: it closes when that worked, else it says why and keeps everything typed. */
  const send: SubmitFunction = () => {
    busy = true
    failure = null
    return async ({ result, update }) => {
      if (result.type === 'success') {
        await update({ reset: false })
        if (shown?.what === 'add') typed = blank()
        closed()
      } else if (result.type === 'failure') failure = shownErrorOf(result.data as never)
      else await applyAction(result)
      busy = false
    }
  }

  /** The value, asked for by a click. null: refused, and the page says why. */
  async function reveal(ref: string): Promise<string | null> {
    rowFailure = null
    const body = new FormData()
    body.set('ref', ref)
    const res = await fetch('?/reveal', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } })
    const result = deserialize(await res.text())
    if (result.type === 'success' && typeof result.data?.secret === 'string') return result.data.secret
    if (result.type === 'failure') rowFailure = shownErrorOf(result.data as never)
    else await applyAction(result)
    return null
  }

  async function show(item: KeptSecret) {
    const secret = await reveal(item.ref)
    if (secret === null) return
    value = secret
    start({ what: 'show', entry: item })
  }

  function markCopied(ref: string) {
    copied = ref
    setTimeout(() => {
      if (copied === ref) copied = null
    }, 2000)
  }

  /** One only shared with you copies as its placeholder: that is all there is for you. */
  async function copy(item: KeptSecret) {
    if (item.access === 'shared') await navigator.clipboard.writeText(item.ref)
    else {
      const secret = reveal(item.ref)
      const text = secret.then((v) => {
        if (v === null) throw new Error('not revealed')
        return new Blob([v], { type: 'text/plain' })
      })
      text.catch(() => {}) // a refusal is already said on the page
      // Handed over as a promise: Safari allows the clipboard only inside the click itself.
      const written = navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]).then(
        () => null,
        (err: unknown) => err,
      )
      if ((await secret) === null) return
      const failed = await written
      if (failed) throw failed
    }
    markCopied(item.ref)
  }

  async function copyShown() {
    if (!entry) return
    await navigator.clipboard.writeText(value)
    markCopied(entry.ref)
  }
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_secrets(), m.settings_title())}</title>
</svelte:head>

{#snippet rowButton(label: string, item: KeptSecret, Icon: typeof Copy, onclick: () => void, testid: string)}
  <Button variant="outline" size="icon" title={label} aria-label="{label}: {nameOf(item)}" {onclick} data-testid={testid}><Icon /></Button>
{/snippet}

{#snippet row(item: KeptSecret)}
  <Item.Root variant="outline" data-testid="secret-row">
    <Item.Content>
      <Item.Title>
        {nameOf(item)}
        {#if item.slug && item.slug !== nameOf(item)}<Badge variant="secondary">{item.slug}</Badge>{/if}
      </Item.Title>
      <Item.Description>{about(item)}</Item.Description>
      {#if item.description}<Item.Description>{item.description}</Item.Description>{/if}
    </Item.Content>
    <!-- Narrow: the buttons get their own line in every row, so none cuts the text off. -->
    <Item.Actions class={item.access === 'shared' ? '' : 'basis-full @lg:basis-auto'}>
      {#if item.access !== 'shared'}{@render rowButton(m.settings_secrets_show(), item, Eye, () => show(item), 'secret-show')}{/if}
      {@render rowButton(
        copied === item.ref ? m.settings_secrets_copied() : item.access === 'shared' ? m.settings_secrets_copy() : m.settings_secrets_copy_value(),
        item,
        copied === item.ref ? Check : Copy,
        () => copy(item),
        'secret-copy',
      )}
      {#if item.access !== 'shared'}
        {@render rowButton(m.settings_secrets_share(), item, UserPlus, () => start({ what: 'share', entry: item }), 'secret-share')}
        {@render rowButton(m.settings_secrets_edit(), item, Pencil, () => start({ what: 'edit', entry: item }), 'secret-edit')}
        {@render rowButton(m.settings_secrets_delete(), item, Trash2, () => start({ what: 'delete', entry: item }), 'secret-delete')}
      {/if}
    </Item.Actions>
  </Item.Root>
{/snippet}

<div class="flex min-w-0 flex-col gap-6" data-testid="secrets-settings">
  <SettingsHeader title={m.settings_section_secrets()} description={m.settings_secrets_lead()} testid="secrets-settings-header" />
  {#if error}<ErrorNotice error={error.error} agent={error.agent} testid="secrets-error" />{/if}
  {#if rowFailure}<ErrorNotice error={rowFailure.error} agent={rowFailure.agent} testid="secrets-row-error" />{/if}

  <div class="flex items-center">
    <Button onclick={startAdd} data-testid="secret-add"><Plus />{m.settings_secrets_add()}</Button>
  </div>

  {#if data.secrets.length === 0}
    <Empty.Root data-testid="secrets-empty">
      <Empty.Header>
        <Empty.Media variant="icon"><KeySquare /></Empty.Media>
        <Empty.Title>{m.settings_secrets_empty_title()}</Empty.Title>
        <Empty.Description>{m.settings_secrets_empty_body()}</Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {:else}
    {#each groups as group (group.title)}
      <section class="@container flex min-w-0 flex-col gap-3" data-testid="secrets-group">
        {#if titled}<Heading level={2}>{group.title}</Heading>{/if}
        <Item.Group>
          {#each group.entries as item (item.ref)}{@render row(item)}{/each}
        </Item.Group>
      </section>
    {/each}
  {/if}
</div>

{#snippet problem()}
  {#if failure}<ErrorNotice error={failure.error} agent={failure.agent} testid="secret-dialog-error" />{/if}
{/snippet}

{#snippet buttons()}
  <Dialog.Footer>
    <Button variant="ghost" onclick={closed}>{m.settings_secrets_cancel()}</Button>
    <Button type="submit" disabled={busy} data-testid="secret-save">{busy ? m.settings_secrets_saving() : m.settings_secrets_save()}</Button>
  </Dialog.Footer>
{/snippet}

<Dialog.Root bind:open={() => open === 'add' || open === 'edit', (on) => { if (!on) closed() }}>
  <Dialog.Content data-testid="secret-dialog">
    <Dialog.Header>
      <Dialog.Title>{entry ? m.settings_secrets_edit_title() : m.settings_secrets_add_title()}</Dialog.Title>
    </Dialog.Header>
    <form method="POST" action={entry ? '?/update' : '?/add'} class="grid gap-4" use:enhance={send}>
      {@render problem()}
      {#if entry}<input type="hidden" name="ref" value={entry.ref} />{/if}
      <Field>
        <FieldLabel for="secret-label">{m.settings_secrets_label()}</FieldLabel>
        <Input id="secret-label" name="label" bind:value={typed.label} required={!entry} maxlength={80} autocomplete="off" placeholder={m.settings_secrets_label_placeholder()} />
      </Field>
      {#if !entry}
        <Field>
          <FieldLabel for="secret-value">{m.settings_secrets_value()}</FieldLabel>
          <Input id="secret-value" name="secret" type="password" bind:value={typed.secret} required autocomplete="new-password" />
        </Field>
        <FieldSeparator>{m.settings_secrets_optional()}</FieldSeparator>
      {/if}
      <div class="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel for="secret-location">{m.settings_secrets_location()}</FieldLabel>
          <Input id="secret-location" name="location" bind:value={typed.location} maxlength={300} autocomplete="off" placeholder={m.settings_secrets_location_placeholder()} />
        </Field>
        <Field>
          <FieldLabel for="secret-username">{m.settings_secrets_username()}</FieldLabel>
          <Input id="secret-username" name="username" bind:value={typed.username} maxlength={200} autocomplete="off" placeholder={m.settings_secrets_username_placeholder()} />
        </Field>
      </div>
      <Field>
        <FieldLabel for="secret-slug">{m.settings_secrets_slug()}</FieldLabel>
        <Input
          id="secret-slug"
          name="slug"
          bind:value={typed.slug}
          onchange={() => (typed.slug = secretSlug(typed.slug))}
          maxlength={60}
          autocomplete="off"
          placeholder={m.settings_secrets_slug_placeholder()}
        />
        <FieldDescription>{m.settings_secrets_slug_hint()}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel for="secret-description">{m.settings_secrets_description()}</FieldLabel>
        <Input id="secret-description" name="description" bind:value={typed.description} maxlength={1000} autocomplete="off" placeholder={m.settings_secrets_description_placeholder()} />
      </Field>
      {@render buttons()}
    </form>
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={() => open === 'show', (on) => { if (!on) closed() }}>
  <Dialog.Content data-testid="secret-show-dialog">
    <Dialog.Header>
      <Dialog.Title>{entry ? nameOf(entry) : ''}</Dialog.Title>
    </Dialog.Header>
    {#if entry?.username}
      <Field>
        <FieldLabel for="secret-shown-username">{m.settings_secrets_username()}</FieldLabel>
        <Input id="secret-shown-username" value={entry.username} readonly />
      </Field>
    {/if}
    <Field>
      <FieldLabel for="secret-shown">{entry ? secretKindName(entry.kind) : ''}</FieldLabel>
      {#if value.includes('\n')}<Textarea id="secret-shown" {value} readonly rows={6} />
      {:else}<Input id="secret-shown" {value} readonly autocomplete="off" />{/if}
    </Field>
    <Dialog.Footer>
      <Button variant="ghost" onclick={closed}>{m.settings_secrets_close()}</Button>
      <Button onclick={copyShown} data-testid="secret-show-copy">
        {#if copied === entry?.ref}<Check />{m.settings_secrets_copied()}{:else}<Copy />{m.settings_secrets_copy_value()}{/if}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={() => open === 'share', (on) => { if (!on) closed() }}>
  <Dialog.Content data-testid="secret-share-dialog">
    <Dialog.Header>
      <Dialog.Title>{m.settings_secrets_share_title({ name: entry ? nameOf(entry) : '' })}</Dialog.Title>
      <Dialog.Description>{m.settings_secrets_share_body()}</Dialog.Description>
    </Dialog.Header>
    {#if data.people.length === 0}
      <Text as="p" tone="muted">{m.settings_secrets_share_nobody()}</Text>
    {:else}
      <form method="POST" action="?/share" class="grid gap-4" use:enhance={send}>
        {@render problem()}
        <input type="hidden" name="ref" value={entry?.ref ?? ''} />
        {#each sharing.filter((id) => !sharedNow.includes(id)) as id (id)}<input type="hidden" name="share_with" value={id} />{/each}
        {#each sharedNow.filter((id) => !sharing.includes(id)) as id (id)}<input type="hidden" name="stop_sharing_with" value={id} />{/each}
        <div class="grid gap-3">
          {#each data.people.filter((p) => p.id !== entry?.owner?.id) as person (person.id)}
            <Field orientation="horizontal">
              <Checkbox
                id="secret-share-{person.id}"
                bind:checked={
                  () => sharing.includes(person.id),
                  (on) => (sharing = on ? [...sharing, person.id] : sharing.filter((id) => id !== person.id))
                }
              />
              <FieldLabel for="secret-share-{person.id}" class="flex items-center">
                <UserAvatar name={person.name} size="sm" />{person.name}
              </FieldLabel>
            </Field>
          {/each}
        </div>
        <Dialog.Footer>
          <Button variant="ghost" onclick={closed}>{m.settings_secrets_cancel()}</Button>
          <Button type="submit" disabled={busy || (sharing.length === sharedNow.length && sharing.every((id) => sharedNow.includes(id)))} data-testid="secret-share-save">
            {busy ? m.settings_secrets_saving() : m.settings_secrets_save()}
          </Button>
        </Dialog.Footer>
      </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={() => open === 'delete', (on) => { if (!on) closed() }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.settings_secrets_delete_title({ name: entry ? nameOf(entry) : '' })}</AlertDialog.Title>
      <AlertDialog.Description>{m.settings_secrets_delete_body()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.settings_secrets_cancel()}</AlertDialog.Cancel>
      <form
        method="POST"
        action="?/remove"
        use:enhance={() => {
          // The answer (gone, or why not) is on the page, so the question closes first.
          closed()
        }}
      >
        <input type="hidden" name="ref" value={entry?.ref ?? ''} />
        <Button type="submit" variant="destructive" data-testid="secret-delete-confirm">{m.settings_secrets_delete()}</Button>
      </form>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
