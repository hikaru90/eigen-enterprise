<script lang="ts">
  import type { ContactVisibility } from '../types'
  import { untrack } from 'svelte'
  import { resolve } from '$app/paths'
  import { m } from '$lib/paraglide/messages.js'
  import { CONTACT_VISIBILITIES } from '../types'
  import { VISIBILITY_LABEL } from './labels'

  /**
   * Who sees a new contact (or an import): Private or Whole team, starting at
   * the person's default for new contacts (Contacts settings). Posts
   * `visibility` = private | team.
   */
  let {
    initial,
    plural = false,
    testid = 'contact-visibility',
  }: {
    /** The person's default (theirs, else the company's, else private). */
    initial: ContactVisibility
    /** An import: "them" instead of "it". */
    plural?: boolean
    testid?: string
  } = $props()

  // Starts at the default (the prop's first value); the person may change it here.
  let chosen = $state<ContactVisibility>(untrack(() => initial))

  const hint = $derived(
    chosen === 'team'
      ? plural
        ? m.contacts_visibility_hint_team_many()
        : m.contacts_visibility_hint_team_one()
      : plural
        ? m.contacts_visibility_hint_private_many()
        : m.contacts_visibility_hint_private_one(),
  )
</script>

<fieldset class="grid gap-1.5" data-testid={testid}>
  <legend class="text-sm font-medium">{plural ? m.contacts_who_sees_many() : m.contacts_who_sees_one()}</legend>
  <div class="flex flex-wrap gap-4">
    {#each CONTACT_VISIBILITIES as v (v)}
      <label class="flex items-center gap-2 text-sm">
        <input type="radio" name="visibility" value={v} bind:group={chosen} data-testid={`${testid}-${v}`} />
        {VISIBILITY_LABEL[v]()}
        {#if v === initial}<span class="text-xs text-muted-foreground">{m.contacts_your_default()}</span>{/if}
      </label>
    {/each}
  </div>
  <p class="text-xs text-muted-foreground">
    {hint}
    <a class="underline hover:text-foreground" href={resolve('/m/email/people/settings')}>{m.contacts_change_default()}</a>
  </p>
</fieldset>
