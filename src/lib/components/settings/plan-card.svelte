<script lang="ts">
  import { m } from '$lib/paraglide/messages.js'
  import type { PlanUsage } from '$lib/plan/plan'

  /** Settings → Members: what the company's hosting plan includes and how much of it is used (settings.plan_get). */
  let { plan, isOwner }: { plan: PlanUsage; isOwner: boolean } = $props()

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
  ])
</script>

<section class="mt-10 space-y-3" data-testid="plan-card">
  <h3 class="text-sm font-semibold">{m.settings_plan_title()}</h3>
  <dl class="divide-y divide-border border border-border text-xs">
    {#each rows as r (r.id)}
      <div class="flex flex-wrap justify-between gap-x-4 gap-y-1 px-3 py-2" data-testid="plan-{r.id}">
        <dt class="text-muted-foreground">{r.label}</dt>
        <dd>{r.value}</dd>
        {#if r.note}<dd class="w-full text-destructive">{r.note}</dd>{/if}
      </div>
    {/each}
  </dl>
  {#if isOwner}
    <form method="post" action="?/billing" class="space-y-1">
      <button type="submit" class="h-9 border border-border px-3 text-xs hover:border-primary" data-testid="plan-billing">{m.settings_plan_billing()}</button>
      <p class="text-muted-foreground text-xs">{m.settings_plan_billing_body()}</p>
    </form>
  {/if}
</section>
