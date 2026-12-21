<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { invalidateAll } from '$app/navigation'
  import { formatAiEur } from '$lib/ai-usage/billing'
  import type { AiCreditView } from '$lib/ai-usage/credit'
  import AiCreditBuy from '$lib/components/ai-credit/ai-credit-buy.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Settings → AI, "AI credit" on a hosted plan: what is left, and the owner buys more. Admins see it; only the owner pays.
   * When the hosting reports SEO data (DataForSEO through eigenEnterprise Cloud), the one balance's use shows as "AI" and "SEO data".
   */
  let { credit, isOwner }: { credit: AiCreditView; isOwner: boolean } = $props()
  let bought = $state(false)
</script>

<section class="space-y-3" data-testid="ai-credit">
  <div>
    <Heading level={3}>{m.ai_credit_title()}</Heading>
    <p class="mt-1 text-sm text-muted-foreground">{m.ai_credit_intro()}</p>
    {#if isOwner}<p class="mt-1 text-sm text-muted-foreground" data-testid="ai-credit-own-key">{m.ai_credit_own_key()}</p>{/if}
  </div>
  <div class="space-y-5 rounded-lg border border-border p-4">
    <p class="text-sm" data-testid="ai-credit-left">
      {credit.leftEur > 0 ? m.ai_credit_left({ amount: formatAiEur(credit.leftEur) }) : credit.paidEur > 0 ? m.ai_credit_used_up() : m.ai_credit_none()}
    </p>
    {#if credit.aiUsedEur !== undefined && credit.dataUsedEur !== undefined}
      <dl class="space-y-1 text-sm text-muted-foreground" data-testid="ai-credit-used">
        <div class="flex justify-between gap-4">
          <dt>{m.ai_credit_used_ai()}</dt>
          <dd class="tabular-nums">{m.ai_credit_used_amount({ amount: formatAiEur(credit.aiUsedEur) })}</dd>
        </div>
        <div class="flex justify-between gap-4">
          <dt>{m.ai_credit_used_seo_data()}</dt>
          <dd class="tabular-nums">{m.ai_credit_used_amount({ amount: formatAiEur(credit.dataUsedEur) })}</dd>
        </div>
      </dl>
    {/if}
    {#if bought}<p class="text-sm" role="status">{m.ai_credit_thanks()}</p>{/if}
    {#if isOwner}
      <AiCreditBuy
        {credit}
        onbought={() => {
          bought = true
          void invalidateAll()
        }}
      />
    {:else}
      <p class="text-sm text-muted-foreground">{m.ai_credit_owner_only()}</p>
    {/if}
  </div>
</section>
