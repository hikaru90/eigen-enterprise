<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { enhance } from '$app/forms'
  import { formatAiEur } from '$lib/ai-usage/billing'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import type { AiMonthlyLimitView } from '$lib/kernel/ai-monthly-limit-tools'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Settings → AI, "Monthly AI limit" (owner and admins; ?/setAiMonthlyLimit →
   * settings.ai_monthly_limit_set). Shown only where eigenInference is invoiced in EUR.
   */
  let { limit, spentEur, message }: { limit: AiMonthlyLimitView; spentEur: number; message?: string } = $props()
  /** On a hosted plan nothing is spent before somebody set a budget. */
  const off = $derived(limit.budgetRequired && limit.limitEur === null)
  const reached = $derived(limit.limitEur !== null && spentEur >= limit.limitEur)
</script>

<section class="space-y-3" data-testid="ai-monthly-limit">
  <div>
    <Heading level={3}>{m.settings_ai_limit_title()}</Heading>
    <p class="mt-1 text-sm text-muted-foreground">{limit.budgetRequired ? m.settings_ai_budget_intro() : m.settings_ai_limit_intro()}</p>
  </div>
  <div class="space-y-3 rounded-lg border border-border p-4">
    <form method="post" action="?/setAiMonthlyLimit" use:enhance class="flex items-end gap-3">
      <div class="space-y-1.5">
        <Label for="ai-monthly-limit">{m.settings_ai_limit_label()}</Label>
        <Input
          dictation={false}
          id="ai-monthly-limit"
          name="limitEur"
          type="number"
          min={limit.budgetRequired ? '0' : '0.01'}
          step="0.01"
          inputmode="decimal"
          value={limit.limitEur === null ? '' : limit.limitEur.toFixed(2)}
          placeholder={limit.budgetRequired ? '0.00' : m.settings_ai_cap_placeholder()}
          class="w-40 font-mono"
        />
      </div>
      <Button type="submit" variant="outline">{m.settings_ai_cap_save()}</Button>
    </form>
    <p class="text-sm text-muted-foreground" data-testid="ai-monthly-limit-spent">
      {off ? m.settings_ai_budget_off() : reached ? m.settings_ai_limit_reached({ amount: formatAiEur(spentEur) }) : m.settings_ai_limit_spent({ amount: formatAiEur(spentEur) })}
    </p>
    {#if message}
      <p class="text-sm text-muted-foreground" role="status">{message}</p>
    {/if}
  </div>
</section>
