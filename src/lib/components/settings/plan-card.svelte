<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { Button } from '$lib/components/ui/button'
  import { formatEur } from '$lib/domains/contract'
  import { m } from '$lib/paraglide/messages.js'
  import type { PlanUsage } from '$lib/plan/plan'

  /**
   * Settings → Members: what the company's hosting plan includes and how much of it is used (settings.plan_get).
   * On Free, the owner sees how to get Professional (wish cb1be164): it starts with the 3rd person, so the
   * button opens the invite with the price to agree to (settings.plan_upgrade runs with that invite).
   */
  let { plan, isOwner, onupgrade }: { plan: PlanUsage; isOwner: boolean; onupgrade?: () => void } = $props()

  /** Free = a seat cap and a price for the next person; Professional has no cap. */
  const onFree = $derived(plan.limited && plan.people.max !== null && plan.nextPerson !== null)

  const number = new Intl.NumberFormat()
  const gb = (bytes: number) => `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1024 ** 3)} GB`
  const of = (used: string, max: string | null) => (max === null ? used : m.settings_plan_of({ used, max }))
  const full = (a: { used: number; max: number | null }) => a.max !== null && a.used >= a.max

  const rows = $derived([
    { id: 'people', label: m.settings_plan_people(), value: of(number.format(plan.people.used), plan.people.max === null ? null : number.format(plan.people.max)), note: null },
    { id: 'storage', label: m.settings_plan_storage(), value: of(gb(plan.storageBytes.used), plan.storageBytes.max === null ? null : gb(plan.storageBytes.max)), note: full(plan.storageBytes) ? m.settings_plan_storage_full() : null },
    { id: 'memories', label: m.settings_plan_memories(), value: of(number.format(plan.memories.used), plan.memories.max === null ? null : number.format(plan.memories.max)), note: full(plan.memories) ? m.settings_plan_memories_full() : null },
    { id: 'coworkers', label: m.settings_plan_coworkers(), value: plan.coworkers ? m.settings_plan_included() : m.settings_plan_from_third(), note: null },
    { id: 'backups', label: m.settings_plan_backups(), value: plan.backups ? m.settings_plan_included() : m.settings_plan_from_third(), note: null },
    { id: 'crm', label: m.settings_plan_crm(), value: plan.crm ? m.settings_plan_included() : m.settings_plan_from_third(), note: null },
    { id: 'seo', label: m.settings_plan_seo(), value: plan.seo ? m.settings_plan_included() : m.settings_plan_from_third(), note: null },
    { id: 'ledger', label: m.settings_plan_ledger(), value: plan.ledger ? m.settings_plan_included() : m.settings_plan_from_third(), note: null },
  ])
</script>

<section class="mt-10 space-y-3" data-testid="plan-card">
  <Heading level={3}>{m.settings_plan_title()}</Heading>
  <dl class="divide-y divide-border border border-border text-xs">
    {#each rows as r (r.id)}
      <div class="flex flex-wrap justify-between gap-x-4 gap-y-1 px-3 py-2" data-testid="plan-{r.id}">
        <dt class="text-muted-foreground">{r.label}</dt>
        <dd>{r.value}</dd>
        {#if r.note}<dd class="w-full text-destructive">{r.note}</dd>{/if}
      </div>
    {/each}
  </dl>
  {#if isOwner && onFree && onupgrade && plan.nextPerson}
    <div class="space-y-1" data-testid="plan-upgrade-offer">
      <Button
        onclick={onupgrade}
        data-testid="plan-upgrade-open">{m.settings_plan_upgrade_button()}</Button
      >
      <p class="text-muted-foreground text-xs">{m.settings_plan_upgrade_card_body({ price: formatEur(plan.nextPerson.seatCents) })}</p>
    </div>
  {/if}
  {#if isOwner}
    <form method="post" action="?/billing" class="space-y-1">
      <Button variant="outline" type="submit" data-testid="plan-billing">{m.settings_plan_billing()}</Button>
      <p class="text-muted-foreground text-xs">{m.settings_plan_billing_body()}</p>
    </form>
  {/if}
</section>
