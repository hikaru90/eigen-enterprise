<script lang="ts">
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The events a webhook gets, as plain checkboxes named `eventTypes` (the form posts them as they are).
   * Nothing ticked = every event, said in words under the list.
   */
  let {
    events,
    selected = [],
    domains = [],
    selectedDomains = [],
    idPrefix,
  }: {
    events: readonly { type: string; group: string }[]
    selected?: readonly string[]
    /** The company's sender domains: a webhook may get only their mail events (checkboxes named `domains`). */
    domains?: readonly string[]
    selectedDomains?: readonly string[]
    idPrefix: string
  } = $props()

  const GROUP: Record<string, () => string> = {
    email: m.email_webhooks_group_email,
    contact: m.email_webhooks_group_contact,
    domain: m.email_webhooks_group_domain,
    campaign: m.email_webhooks_group_campaign,
  }
  const groups = $derived(
    [...new Set(events.map((e) => e.group))].map((g) => ({ group: g, events: events.filter((e) => e.group === g) })),
  )
</script>

<fieldset class="grid gap-3" data-testid={`${idPrefix}-events`}>
  <legend class="text-sm font-medium">{m.email_webhooks_events()}</legend>
  {#each groups as g (g.group)}
    <div>
      <p class="text-xs text-muted-foreground">{GROUP[g.group]?.() ?? g.group}</p>
      <div class="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2 @3xl:grid-cols-3">
        {#each g.events as e (e.type)}
          <label class="flex items-center gap-2 text-sm" for={`${idPrefix}-${e.type}`}>
            <input
              id={`${idPrefix}-${e.type}`}
              type="checkbox"
              name="eventTypes"
              value={e.type}
              checked={selected.includes(e.type)}
              class="size-4 rounded-sm border-input accent-foreground"
            />
            <code class="text-[13px]">{e.type}</code>
          </label>
        {/each}
      </div>
    </div>
  {/each}
  <p class="text-xs text-muted-foreground">{m.email_webhooks_events_hint()}</p>
</fieldset>

{#if domains.length > 0}
  <fieldset class="grid gap-1" data-testid={`${idPrefix}-domains`}>
    <legend class="text-sm font-medium">{m.email_webhooks_domains()}</legend>
    <div class="mt-1 flex flex-wrap gap-x-4 gap-y-1">
      {#each domains as d (d)}
        <label class="flex items-center gap-2 text-sm" for={`${idPrefix}-domain-${d}`}>
          <input
            id={`${idPrefix}-domain-${d}`}
            type="checkbox"
            name="domains"
            value={d}
            checked={selectedDomains.includes(d)}
            class="size-4 rounded-sm border-input accent-foreground"
          />
          {d}
        </label>
      {/each}
    </div>
    <p class="text-xs text-muted-foreground">{m.email_webhooks_domains_hint()}</p>
  </fieldset>
{/if}
