<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { tick } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import * as RadioGroup from '$lib/components/ui/radio-group'
  import { Switch } from '$lib/components/ui/switch'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: PageProps = $props()
  let busy = $state(false)
  let memberId = $state('')
  let localPart = $state('')
  /** A new shared address belongs to one person (the default) or is read by a group. */
  let readBy = $state<'person' | 'group'>('person')

  const feedback = (action: string) =>
    form && form.action === action
      ? (form as { ok?: boolean; error?: string; address?: string })
      : null

  /** The change was saved, but Amazon refused to update the receipt rules. */
  const receivingError = $derived(
    form && 'receivingError' in form ? shownErrorOf(form.receivingError) : null,
  )
  const assignError = $derived(shownErrorOf(feedback('assign')))
  const sharedError = $derived(shownErrorOf(feedback('shared')))

  const unassigned = $derived(data.admin?.members.filter((mem) => mem.mailbox === null) ?? [])

  /** Picking a member fills in their suggested address; the owner can still change it. */
  function pickMember(event: Event) {
    memberId = (event.currentTarget as HTMLSelectElement).value
    localPart = unassigned.find((mem) => mem.id === memberId)?.suggested ?? ''
  }

  type RowMode = 'address' | 'alias' | 'owner' | 'delete'
  /** Which row has its change-address, add-alias, change-owner or delete form open. */
  let open = $state<{ id: string; mode: RowMode } | null>(null)
  function toggle(id: string, mode: RowMode) {
    open = open?.id === id && open.mode === mode ? null : { id, mode }
  }

  /** As `submitting`, and the row's form closes once the change went through. */
  const closingAfter = () => {
    busy = true
    return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
      await update()
      busy = false
      if (result.type === 'success') open = null
    }
  }

  /** As `submitting`; the member and address picked are cleared once the mailbox is there (never the next member by accident). */
  const assigning = () => {
    busy = true
    return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
      await update()
      busy = false
      if (result.type === 'success') memberId = localPart = ''
    }
  }

  /** As `submitting`, for a form that shows a saved value: it keeps what was picked. */
  const saving = () => {
    busy = true
    return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
      await update({ reset: false })
      busy = false
    }
  }

  const submitting = () => {
    busy = true
    return async ({ update }: { update: () => Promise<void> }) => {
      await update()
      busy = false
    }
  }

  function size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }

  /** Each mailbox's three AI switches save at once: its form is posted when the hidden field has taken the new value. */
  const aiForms: Record<string, HTMLFormElement> = {}
  const saveAi = (mailboxId: string) => void tick().then(() => aiForms[mailboxId]?.requestSubmit())
</script>

<svelte:head><title>{docTitle(m.email_mailboxes_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_mailboxes_title()}
  description={m.email_mailboxes_description()}
/>

{#snippet aiSwitches(b: { id: string; address: string; aiTriage: boolean; aiReplies: boolean; aiSpam: boolean })}
  <form
    bind:this={aiForms[b.id]}
    method="POST"
    action="?/ai"
    class="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs"
    data-testid={`mailbox-ai-${b.address}`}
    use:enhance={() => async ({ update }) => update({ reset: false })}
  >
    <input type="hidden" name="mailboxId" value={b.id} />
    <label class="flex items-center gap-2">
      <Switch size="sm" name="triage" checked={b.aiTriage} onCheckedChange={() => saveAi(b.id)} />
      {m.email_mailboxes_ai_triage()}
    </label>
    <label class="flex items-center gap-2">
      <Switch size="sm" name="replies" checked={b.aiReplies} onCheckedChange={() => saveAi(b.id)} />
      {m.email_mailboxes_ai_replies()}
    </label>
    <label class="flex items-center gap-2">
      <Switch size="sm" name="spam" checked={b.aiSpam} onCheckedChange={() => saveAi(b.id)} />
      {m.email_mailboxes_ai_spam()}
    </label>
  </form>
{/snippet}

{#if receivingError}
  <ErrorNotice
    error={m.email_mailboxes_receiving_error({ error: receivingError.error })}
    agent={receivingError.agent}
    class="mt-4 max-w-3xl rounded-lg border border-destructive/40 px-4 py-3"
    testid="mailboxes-receiving-error"
  >
    <a class="underline underline-offset-4" href={resolve('/m/email/setup')}
      >{m.email_mailboxes_see_receiving()}</a
    >
  </ErrorNotice>
{/if}

{#if !data.admin}
  {@const aiError = shownErrorOf(feedback('ai'))}
  {#if aiError}<ErrorNotice {...aiError} class="mt-4" />{/if}
  {#if data.mine.length === 0}
    <p class="mt-4 text-sm text-muted-foreground" data-testid="mailboxes-none">
      {m.email_mailboxes_none()}
    </p>
  {:else}
    <ul
      class="mt-6 divide-y divide-border rounded-lg border border-border"
      data-testid="mailboxes-mine"
    >
      {#each data.mine as b (b.address)}
        <li class="px-4 py-3 text-sm sm:px-5">
          <span class="font-medium">{b.address}</span>
          <span class="text-muted-foreground">
            · {b.kind === 'personal' ? m.email_mailboxes_yours() : m.contribute_share_state_shared()}{b.disabled
              ? ` · ${m.email_mailboxes_receives_no_new_mail()}`
              : ''}</span
          >
          {#if b.aliases.length}<span class="block text-xs text-muted-foreground"
              >{m.email_mailboxes_also({ aliases: b.aliases.join(', ') })}</span
            >{/if}
          <div class="mt-2">{@render aiSwitches(b)}</div>
        </li>
      {/each}
    </ul>
  {/if}
{:else if data.admin.domains.length === 0}
  <p class="mt-4 max-w-2xl text-sm text-muted-foreground" data-testid="mailboxes-need-domain">
    {m.email_mailboxes_need_domain()} <a
      class="underline underline-offset-4"
      href={resolve('/m/email/setup')}>{m.email_add_domain_link()}</a
    >.
  </p>
{:else}
  <section class="mt-6 grid max-w-3xl gap-3" aria-labelledby="assign-heading">
    <Heading level={3} id="assign-heading">{m.email_mailboxes_assign_heading()}</Heading>
    {#if unassigned.length === 0}
      <p class="text-sm text-muted-foreground">{m.email_mailboxes_all_assigned()}</p>
    {:else}
      <form
        method="POST"
        action="?/assign"
        class="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
        data-testid="mailbox-assign"
        use:enhance={assigning}
      >
        <div class="grid gap-1.5">
          <Label for="assign-member">{m.email_mailboxes_member()}</Label>
          <NativeSelect
            id="assign-member"
            name="memberId"
            required
            containerClass="w-full"
            disabled={busy}
            bind:value={memberId}
            onchange={pickMember}
          >
            <option value="" disabled>{m.email_mailboxes_pick_member()}</option>
            {#each unassigned as mem (mem.id)}<option value={mem.id}>{mem.name}</option>{/each}
          </NativeSelect>
        </div>
        <div class="grid gap-1.5">
          <Label for="assign-local">{m.email_address()}</Label>
          <Input
            dictation={false}
            id="assign-local"
            name="localPart"
            required
            placeholder={m.email_mailboxes_placeholder_local()}
            bind:value={localPart}
            disabled={busy}
          />
        </div>
        <div class="grid gap-1.5">
          <Label for="assign-domain">{m.email_domain()}</Label>
          <NativeSelect id="assign-domain" name="domainId" required containerClass="w-full" disabled={busy}>
            {#each data.admin.domains as d (d.id)}<option value={d.id}>@{d.name}</option>{/each}
          </NativeSelect>
        </div>
        <Button type="submit" disabled={busy}>{m.email_mailboxes_assign()}</Button>
        {#if assignError}<ErrorNotice {...assignError} class="sm:col-span-4" />{/if}
        {#if feedback('assign')?.ok}<p class="text-sm sm:col-span-4" role="status">
            {m.email_mailboxes_ready({ address: feedback('assign')?.address ?? '' })}
          </p>{/if}
      </form>
    {/if}
  </section>

  <section class="mt-8 grid max-w-3xl gap-3" aria-labelledby="shared-heading">
    <Heading level={3} id="shared-heading">{m.email_mailboxes_shared_heading()}</Heading>
    <form
      method="POST"
      action="?/shared"
      class="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
      data-testid="mailbox-shared"
      use:enhance={submitting}
    >
      <!-- Posted by a hidden field: the radio group's own one is emptied when the form resets after a save. -->
      <input type="hidden" name="readBy" value={readBy} />
      <RadioGroup.Root
        bind:value={() => readBy, (v) => (readBy = v as typeof readBy)}
        disabled={busy}
        aria-label={m.email_mailboxes_read_by()}
        class="flex flex-wrap items-center gap-4 text-sm sm:col-span-4"
      >
        <label class="flex items-center gap-2">
          <RadioGroup.Item value="person" />
          {m.email_mailboxes_read_by_person()}
        </label>
        <label class="flex items-center gap-2">
          <RadioGroup.Item value="group" disabled={data.admin.groups.length === 0} />
          {m.email_mailboxes_read_by_group()}
        </label>
      </RadioGroup.Root>
      <div class="grid gap-1.5">
        <Label for="shared-local">{m.email_address()}</Label>
        <Input
          dictation={false}
          id="shared-local"
          name="localPart"
          required
          placeholder={m.email_mailboxes_placeholder_shared()}
          disabled={busy}
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="shared-domain">{m.email_domain()}</Label>
        <NativeSelect id="shared-domain" name="domainId" required containerClass="w-full" disabled={busy}>
          {#each data.admin.domains as d (d.id)}<option value={d.id}>@{d.name}</option>{/each}
        </NativeSelect>
      </div>
      {#if readBy === 'person'}
        <div class="grid gap-1.5">
          <Label for="shared-owner">{m.email_mailboxes_owner()}</Label>
          <NativeSelect id="shared-owner" name="ownerId" required containerClass="w-full" disabled={busy}>
            <option value="" disabled selected>{m.email_mailboxes_pick_owner()}</option>
            {#each data.admin.members as mem (mem.id)}<option value={mem.id}>{mem.name}</option>{/each}
          </NativeSelect>
        </div>
      {:else}
        <div class="grid gap-1.5">
          <Label for="shared-group">{m.email_mailboxes_read_by()}</Label>
          <NativeSelect id="shared-group" name="groupId" required containerClass="w-full" disabled={busy}>
            {#each data.admin.groups as g (g.id)}<option value={g.id}>{g.name}</option>{/each}
          </NativeSelect>
        </div>
      {/if}
      <Button type="submit" disabled={busy}>{m.email_add()}</Button>
      <p class="text-xs text-muted-foreground sm:col-span-4">
        {#if readBy === 'person'}
          {m.email_mailboxes_owner_hint()}
        {/if}
        {#if data.admin.groups.length === 0}
          {m.email_mailboxes_shared_need_group()} <a
            class="underline underline-offset-4"
            href={resolve('/settings/members')}>{m.email_mailboxes_create_group_link()}</a
          > {m.email_mailboxes_first()}
        {/if}
      </p>
      {#if sharedError}<ErrorNotice {...sharedError} class="sm:col-span-4" />{/if}
    </form>
  </section>

  {#if data.admin.mailboxes.length > 0}
    <section class="mt-8 grid max-w-3xl gap-3" aria-labelledby="catch-all-heading">
      <Heading level={3} id="catch-all-heading">
        {m.email_mailboxes_catch_all_heading()}
      </Heading>
      <p class="text-xs text-muted-foreground">{m.email_mailboxes_catch_all_hint()}</p>
      {#each data.admin.domains as d (d.id)}
        <form
          method="POST"
          action="?/catchAll"
          class="flex flex-wrap items-center gap-2"
          data-testid={`catch-all-${d.name}`}
          use:enhance={saving}
        >
          <input type="hidden" name="domainId" value={d.id} />
          <span class="w-40 truncate text-sm">@{d.name}</span>
          <NativeSelect
            name="mailboxId"
            aria-label={m.email_mailboxes_catch_all_for({ domain: `@${d.name}` })}
            value={data.admin.catchAlls.find((c) => c.domainId === d.id)?.mailboxId ?? ''}
            disabled={busy}
          >
            <option value="">{m.email_mailboxes_catch_all_off()}</option>
            {#each data.admin.mailboxes as b (b.id)}<option value={b.id}>{b.address}</option>{/each}
          </NativeSelect>
          <Button type="submit" variant="outline" disabled={busy}
            >{m.email_mailboxes_save()}</Button
          >
        </form>
      {/each}
    </section>
  {/if}

  {#each ['ai', 'alias', 'removeAlias', 'setAddress', 'setOwner', 'catchAll', 'deleteMailbox', 'disable', 'enable'] as a (a)}
    {@const shown = shownErrorOf(feedback(a))}
    {#if shown}<ErrorNotice {...shown} class="mt-4" />{/if}
  {/each}

  {#if data.admin.mailboxes.length === 0}
    <p class="mt-8 text-sm text-muted-foreground" data-testid="mailboxes-empty">
      {m.email_mailboxes_empty()}
    </p>
  {:else}
    <ul
      class="mt-8 divide-y divide-border rounded-lg border border-border"
      data-testid="mailboxes-list"
    >
      {#each data.admin.mailboxes as b (b.id)}
        {@const openHere = open?.id === b.id ? open.mode : null}
        <li class="grid gap-3 px-4 py-3 sm:px-5" data-testid={`mailbox-row-${b.address}`}>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium">{b.address}</span>
              <span class="block text-xs text-muted-foreground">
                {b.kind === 'personal'
                  ? b.holder
                  : b.groupId === null
                    ? m.email_mailboxes_shared_owned_by({ holder: b.holder })
                    : m.email_mailboxes_shared_read_by({ holder: b.holder })} · {m.email_mailboxes_counts({ messages: b.messages, unread: b.unread })} · {size(b.sizeBytes)}
              </span>
            </span>
            {#if b.disabled}
              <span
                class="rounded-full border border-border px-2 py-0.5 text-xs font-medium"
                data-testid="mailbox-disabled">{m.email_mailboxes_disabled_badge()}</span
              >
            {/if}
          </div>

          {#if b.aliases.length}
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs text-muted-foreground">{m.email_mailboxes_also_receives()}</span>
              <ul class="flex flex-wrap gap-2" aria-label={m.email_mailboxes_aliases_of({ address: b.address })}>
                {#each b.aliases as alias (alias)}
                  <li
                    class="flex items-center gap-1 rounded-full border border-border py-0.5 pr-1 pl-2.5 text-xs"
                  >
                    {alias}
                    <form method="POST" action="?/removeAlias" use:enhance>
                      <input type="hidden" name="address" value={alias} />
                      <Button
                        type="submit"
                        size="xs"
                        variant="ghost"
                        class="text-destructive"
                        aria-label={m.email_mailboxes_remove_alias({ alias })}>{m.coworkers_remove()}</Button
                      >
                    </form>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}

          {@render aiSwitches(b)}

          <div class="flex flex-wrap items-center gap-2">
            <Button
              variant={openHere === 'address' ? 'secondary' : 'outline'}
              onclick={() => toggle(b.id, 'address')}
              aria-expanded={openHere === 'address'}>{m.email_mailboxes_change_address()}</Button
            >
            <Button
              variant={openHere === 'alias' ? 'secondary' : 'outline'}
              onclick={() => toggle(b.id, 'alias')}
              aria-expanded={openHere === 'alias'}>{m.email_mailboxes_add_alias()}</Button
            >
            {#if b.kind === 'shared'}
              <Button
                variant={openHere === 'owner' ? 'secondary' : 'outline'}
                onclick={() => toggle(b.id, 'owner')}
                aria-expanded={openHere === 'owner'}>{m.email_mailboxes_change_owner()}</Button
              >
            {/if}
            {#if b.disabled}
              <form method="POST" action="?/enable" use:enhance>
                <input type="hidden" name="mailboxId" value={b.id} />
                <Button type="submit" variant="outline">{m.email_mailboxes_turn_on()}</Button>
              </form>
            {:else}
              <form method="POST" action="?/disable" use:enhance>
                <input type="hidden" name="mailboxId" value={b.id} />
                <Button type="submit" variant="ghost">{m.email_mailboxes_stop()}</Button>
              </form>
            {/if}
            <Button
              variant="ghost"
              class="text-destructive"
              onclick={() => toggle(b.id, 'delete')}
              aria-expanded={openHere === 'delete'}>{m.graph_delete()}</Button
            >
          </div>

          {#if openHere === 'address' || openHere === 'alias'}
            <form
              method="POST"
              action={openHere === 'address' ? '?/setAddress' : '?/alias'}
              class="grid gap-2 rounded-md bg-muted/40 p-3"
              use:enhance={closingAfter}
            >
              <p class="text-xs text-muted-foreground">
                {#if openHere === 'address'}
                  {m.email_mailboxes_address_hint({ address: b.address })}
                {:else}
                  {m.email_mailboxes_alias_hint()}
                {/if}
              </p>
              <div class="flex flex-wrap items-end gap-2">
                <input type="hidden" name="mailboxId" value={b.id} />
                <Input
                  dictation={false}
                  name="localPart"
                  required
                  placeholder={openHere === 'address' ? m.email_mailboxes_placeholder_local() : m.email_mailboxes_placeholder_alias()}
                  aria-label={openHere === 'address'
                    ? m.email_mailboxes_new_address_for({ address: b.address })
                    : m.email_mailboxes_new_alias_for({ address: b.address })}
                  disabled={busy}
                />
                <NativeSelect
                  name="domainId"
                  aria-label={m.email_domain()}
                  disabled={busy}
                >
                  {#each data.admin.domains as d (d.id)}<option value={d.id}>@{d.name}</option
                    >{/each}
                </NativeSelect>
                <Button type="submit" disabled={busy}
                  >{openHere === 'address' ? m.email_mailboxes_change_address() : m.email_mailboxes_add_alias()}</Button
                >
                <Button type="button" variant="ghost" onclick={() => (open = null)}
                  >{m.graph_cancel()}</Button
                >
              </div>
            </form>
          {:else if openHere === 'owner'}
            <form
              method="POST"
              action="?/setOwner"
              class="grid gap-2 rounded-md bg-muted/40 p-3"
              use:enhance={closingAfter}
            >
              <p class="text-xs text-muted-foreground">
                {m.email_mailboxes_new_owner_hint({ address: b.address })}
              </p>
              <div class="flex flex-wrap items-end gap-2">
                <input type="hidden" name="mailboxId" value={b.id} />
                <NativeSelect
                  name="memberId"
                  required
                  aria-label={m.email_mailboxes_new_owner_for({ address: b.address })}
                  value={b.ownerId ?? ''}
                  disabled={busy}
                >
                  <option value="" disabled>{m.email_mailboxes_pick_owner()}</option>
                  {#each data.admin.members as mem (mem.id)}<option value={mem.id}>{mem.name}</option
                    >{/each}
                </NativeSelect>
                <Button type="submit" disabled={busy}>{m.email_mailboxes_change_owner()}</Button>
                <Button type="button" variant="ghost" onclick={() => (open = null)}
                  >{m.graph_cancel()}</Button
                >
              </div>
            </form>
          {:else if openHere === 'delete'}
            <form
              method="POST"
              action="?/deleteMailbox"
              class="grid gap-2 rounded-md border border-destructive/40 p-3"
              use:enhance={closingAfter}
              data-testid="mailbox-delete-confirm"
            >
              <input type="hidden" name="mailboxId" value={b.id} />
              <p class="text-sm">
                {b.aliases.length
                  ? m.email_mailboxes_delete_q_aliases({ address: b.address })
                  : m.email_mailboxes_delete_q({ address: b.address })}
                {b.messages === 0
                  ? m.email_mailboxes_delete_rest_none()
                  : b.messages === 1
                    ? m.email_mailboxes_delete_rest_one()
                    : m.email_mailboxes_delete_rest_other({ count: b.messages })}
              </p>
              <div class="flex flex-wrap gap-2">
                <Button type="submit" variant="destructive" disabled={busy}
                  >{m.graph_temporal_remove_event()}</Button
                >
                <Button type="button" variant="ghost" onclick={() => (open = null)}
                  >{m.graph_cancel()}</Button
                >
              </div>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
{/if}
