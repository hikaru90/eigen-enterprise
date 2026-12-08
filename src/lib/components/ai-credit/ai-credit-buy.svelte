<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus'
  import Plus from '@lucide/svelte/icons/plus'
  import { onDestroy } from 'svelte'
  import type { AiCreditView, CreditPurchaseResult } from '$lib/ai-usage/credit'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Buys AI credit with the card on file (POST /api/ai-credit): the amount in steps, and a button that says
   * what it charges. One click is one order: its id stays until the hosting gave a definite answer, so a lost
   * connection can be tried again without paying twice.
   */
  let {
    credit,
    onbought,
    pollMs = 4000,
  }: { credit: AiCreditView; onbought: (credit: AiCreditView) => void; pollMs?: number } = $props()

  // svelte-ignore state_referenced_locally
  let euros = $state(Math.min(credit.maxEuros, Math.max(credit.minEuros, 10)))
  let busy = $state(false)
  let error = $state<string | null>(null)
  let confirmUrl = $state<string | null>(null)
  let requestId: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  onDestroy(() => clearTimeout(timer))

  function choose(next: number) {
    euros = Math.min(credit.maxEuros, Math.max(credit.minEuros, next))
    // Another amount is another order.
    requestId = null
    error = null
  }

  async function pay() {
    if (busy) return
    busy = true
    error = null
    requestId ??= crypto.randomUUID()
    try {
      const res = await fetch('/api/ai-credit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ euros, requestId }) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const r = (await res.json()) as CreditPurchaseResult
      requestId = null
      if (r.state === 'paid') onbought(r.credit)
      else if (r.state === 'confirm') {
        confirmUrl = r.confirmUrl
        timer = setTimeout(() => void waitForPayment(r.credit.paidEur), pollMs)
      } else error = r.state === 'payment_due' ? m.ai_credit_payment_due() : m.ai_credit_declined({ reason: r.reason })
    } catch (err) {
      console.error('[ai-credit] buying failed', err)
      error = m.ai_credit_unclear()
    } finally {
      busy = false
    }
  }

  async function waitForPayment(before: number) {
    try {
      const res = await fetch('/api/ai-credit')
      const body = res.ok ? ((await res.json()) as { credit: AiCreditView | null }) : null
      if (body?.credit && body.credit.paidEur > before) {
        confirmUrl = null
        onbought(body.credit)
        return
      }
    } catch (err) {
      console.error('[ai-credit] reading the credit failed', err)
    }
    timer = setTimeout(() => void waitForPayment(before), pollMs)
  }
</script>

<div class="flex flex-col items-center gap-4" data-testid="ai-credit-buy">
  {#if confirmUrl}
    <p class="text-center text-sm text-balance" role="status">{m.ai_credit_confirm()}</p>
    <Button href={confirmUrl} target="_blank" rel="noopener noreferrer" size="lg" data-testid="ai-credit-confirm">{m.ai_credit_confirm_open()}</Button>
  {:else}
    <div class="flex items-center gap-4" role="group" aria-label={m.ai_credit_amount()}>
      <Button variant="outline" size="icon" aria-label={m.ai_credit_less({ step: credit.stepEuros })} disabled={busy || euros <= credit.minEuros} onclick={() => choose(euros - credit.stepEuros)}><Minus aria-hidden="true" /></Button>
      <output class="min-w-24 text-center text-3xl font-light tabular-nums" aria-live="polite" data-testid="ai-credit-euros">{m.ai_credit_euros({ euros })}</output>
      <Button variant="outline" size="icon" aria-label={m.ai_credit_more({ step: credit.stepEuros })} disabled={busy || euros >= credit.maxEuros} onclick={() => choose(euros + credit.stepEuros)}><Plus aria-hidden="true" /></Button>
    </div>
    <Button size="lg" class="min-w-64" disabled={busy} aria-busy={busy} onclick={() => void pay()} data-testid="ai-credit-pay">
      {busy ? m.ai_credit_paying() : m.ai_credit_pay({ euros })}
    </Button>
    <p class="max-w-sm text-center text-xs text-balance text-muted-foreground">{m.ai_credit_fineprint()}</p>
  {/if}
  {#if error}
    <ErrorNotice class="items-center text-center leading-relaxed" {error} attempted="Buying AI credit (POST /api/ai-credit)" />
  {/if}
</div>
