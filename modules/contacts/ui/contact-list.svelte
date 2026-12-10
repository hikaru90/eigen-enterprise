<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- Edit links add the #details anchor to resolve() */
  import type { ChangeSharing } from '../client'
  import type { ContactDto, ShareChoices, SharingResult } from '../types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import { m } from '$lib/paraglide/messages.js'
  import { relativeDays, STAGE_LABEL, STAGE_ORDER, STAGE_TONE, visibilityLabel } from './labels'
  import ChannelLinks from './channel-links.svelte'
  import SharingBar from './sharing-bar.svelte'

  /**
   * The people, by name: organisation and role, tags, how to reach them, when
   * you were last in touch, and who can see each one (private, the whole team,
   * or the people and groups it is shared with).
   *
   * With `sharing` (Contribute 9d28020a): a checkbox on every row, "Select
   * all" for the contacts shown (the current tag and search), and an action
   * bar for the selected ones — Share with… / Make private in one call.
   *
   * Every row has Edit (the contact's details); with `deletable` (Contribute
   * 830cd748) the rows the person may delete — their own, or any for the
   * owner and admins — also have Delete (asks first; posts `?/delete`).
   */
  let {
    contacts,
    today,
    empty,
    sharing = null,
    deletable = false,
  }: {
    contacts: readonly ContactDto[]
    today: string
    empty: string
    sharing?: {
      choices: ShareChoices
      change: ChangeSharing
      onchanged: () => void | Promise<void>
    } | null
    deletable?: boolean
  } = $props()

  let picked = $state<string[]>([])
  let report = $state<string | null>(null)

  // Only what is shown counts: a selection made before the filter changed doesn't reach hidden contacts.
  const selected = $derived(picked.filter((id) => contacts.some((c) => c.id === id)))
  const allSelected = $derived(contacts.length > 0 && selected.length === contacts.length)
  const someSelected = $derived(selected.length > 0 && !allSelected)

  const daysSince = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)

  function toggle(id: string, on: boolean): void {
    picked = on ? [...picked.filter((x) => x !== id), id] : picked.filter((x) => x !== id)
  }

  function toggleAll(on: boolean): void {
    picked = on ? contacts.map((c) => c.id) : []
  }

  async function done(result: SharingResult): Promise<void> {
    const notYours = result.skipped.filter((s) => s.reason === 'not_yours')
    const gone = result.skipped.length - notYours.length
    const changed = result.changed.length
    const parts = [
      changed === 1 ? m.contacts_sharing_changed_one({ count: changed }) : m.contacts_sharing_changed_other({ count: changed }),
    ]
    if (notYours.length > 0) {
      const names = notYours.map((s) => s.name).join(', ')
      parts.push(
        notYours.length === 1
          ? m.contacts_sharing_skipped_one({ count: notYours.length, names })
          : m.contacts_sharing_skipped_other({ count: notYours.length, names }),
      )
    }
    if (gone > 0) parts.push(gone === 1 ? m.contacts_sharing_gone_one({ count: gone }) : m.contacts_sharing_gone_other({ count: gone }))
    report = parts.join(' ')
    // What wasn't changed stays selected, so nothing is silently dropped.
    picked = picked.filter((id) => !result.changed.includes(id))
    await sharing?.onchanged()
  }
</script>

{#if contacts.length === 0}
  <p class="text-sm text-muted-foreground" data-testid="contacts-empty">{empty}</p>
{:else}
  {#if sharing}
    <div class="flex flex-wrap items-center justify-between gap-2 px-1">
      <label class="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={allSelected}
          indeterminate={someSelected}
          onchange={(e) => toggleAll((e.currentTarget as HTMLInputElement).checked)}
          data-testid="contacts-select-all"
        />
        {m.contacts_select_all({ count: contacts.length })}
      </label>
      {#if report}<p class="text-xs text-muted-foreground" role="status" data-testid="contacts-sharing-report">
          {report}
        </p>{/if}
    </div>
  {/if}
  <ul class="flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-muted-foreground" aria-label={m.contacts_stage_legend()} data-testid="contacts-stage-legend">
    {#each STAGE_ORDER as stage (stage)}
      <li class="flex items-center gap-1.5">
        <span class="size-2 rounded-full" style:background-color={STAGE_TONE[stage]}></span>{STAGE_LABEL[stage].label()}
      </li>
    {/each}
  </ul>
  <ul class="divide-y divide-border rounded-lg border border-border" data-testid="contacts">
    {#each contacts as c (c.id)}
      <li class="flex gap-3 px-4 py-3 sm:px-5" data-testid="contact-row">
        {#if sharing}
          <input
            type="checkbox"
            class="mt-1 shrink-0"
            aria-label={m.drive_select_row({ name: c.name })}
            checked={selected.includes(c.id)}
            onchange={(e) => toggle(c.id, (e.currentTarget as HTMLInputElement).checked)}
            data-testid="contact-select"
          />
        {/if}
        <div class="grid min-w-0 flex-1 gap-1.5">
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span
                class="inline-block size-2 shrink-0 self-center rounded-full"
                style:background-color={STAGE_TONE[c.stage]}
                title={STAGE_LABEL[c.stage].label()}
                role="img"
                aria-label={STAGE_LABEL[c.stage].label()}
                data-testid="contact-stage"
                data-stage={c.stage}
              ></span>
              <a class="truncate text-sm font-medium hover:underline" href={resolve(`/m/email/people/${c.id}`)}>{c.name}</a>
              {#if c.organisation || c.title}
                <span class="text-xs text-muted-foreground">{[c.title, c.organisation].filter(Boolean).join(' · ')}</span>
              {/if}
            </div>
            <span class="flex items-baseline gap-3">
              <span class="text-xs text-muted-foreground" data-testid="contact-visibility">{visibilityLabel(c)}</span>
              <a
                class="text-xs text-muted-foreground hover:text-foreground hover:underline"
                href={resolve(`/m/email/people/${c.id}`) + '#details'}
                aria-label={m.contacts_edit_name({ name: c.name })}
                data-testid="contact-edit">{m.graph_edit()}</a
              >
              {#if deletable && c.canManage}
                <form
                  method="POST"
                  action="?/delete"
                  class="inline"
                  use:enhance={({ cancel }) => {
                    if (!confirm(m.contacts_delete_confirm({ name: c.name }))) cancel()
                  }}
                >
                  <input type="hidden" name="id" value={c.id} />
                  <button
                    type="submit"
                    class="text-xs text-destructive hover:underline"
                    aria-label={m.contacts_delete_name({ name: c.name })}
                    data-testid="contact-delete-row">{m.graph_delete()}</button
                  >
                </form>
              {/if}
            </span>
          </div>
          {#if c.tags.length > 0}
            <ul class="flex flex-wrap gap-1.5" aria-label={m.questions_tags_label()}>
              {#each c.tags as tag (tag)}
                <li class="rounded-full border border-border px-2 py-0.5 text-xs">{tag}</li>
              {/each}
            </ul>
          {/if}
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <ChannelLinks channels={c.channels} limit={3} />
            {#if c.lastContactedOn}
              <span class="text-xs text-muted-foreground">{m.contacts_last_in_touch_when({ when: relativeDays(daysSince(c.lastContactedOn)) })}</span>
            {/if}
          </div>
        </div>
      </li>
    {/each}
  </ul>
  {#if sharing && selected.length > 0}
    <SharingBar ids={selected} choices={sharing.choices} change={sharing.change} ondone={done} onclear={() => (picked = [])} />
  {/if}
{/if}
