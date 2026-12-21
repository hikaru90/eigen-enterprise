<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { enhance } from '$app/forms'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import type { AiReplyBudgetView } from '$lib/kernel/ai-reply-budget-tools'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Settings → AI, "Most one answer may cost" (owner and admins; ?/setAiReplyBudget →
   * settings.ai_reply_budget_set): the company brain's budget per question, in the AI usage
   * overview's currency.
   */
  let { budget, message }: { budget: AiReplyBudgetView; message?: string } = $props()
</script>

<section class="space-y-3" data-testid="ai-reply-budget">
  <div>
    <Heading level={3}>{m.settings_ai_reply_budget_title()}</Heading>
    <p class="mt-1 text-sm text-muted-foreground">{m.settings_ai_reply_budget_intro({ steps: budget.maxSteps })}</p>
  </div>
  <div class="space-y-3 rounded-lg border border-border p-4">
    <form method="post" action="?/setAiReplyBudget" use:enhance class="flex items-end gap-3">
      <div class="space-y-1.5">
        <Label for="ai-reply-budget">{m.settings_ai_reply_budget_label({ currency: budget.currency })}</Label>
        <Input
          dictation={false}
          id="ai-reply-budget"
          name="amount"
          type="number"
          min="0.01"
          max="100"
          step="0.01"
          inputmode="decimal"
          required
          value={budget.amount.toFixed(2)}
          class="w-40 font-mono"
        />
      </div>
      <Button type="submit" variant="outline">{m.settings_ai_reply_budget_save()}</Button>
    </form>
    {#if message}
      <p class="text-sm text-muted-foreground" role="status">{message}</p>
    {/if}
  </div>
</section>
