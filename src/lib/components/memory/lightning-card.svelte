<script lang="ts">
  import Zap from '@lucide/svelte/icons/zap'
  import { onMount } from 'svelte'
  import type { LightningAnswer, LightningView } from '$lib/memory/lightning'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Lightning questions (wishes 2026-12-03 stream M, ported from eigenMesh "Now"): one quick
   * question about the person's own pile, answered in one tap; the answer's response is the next
   * card. A client of memory.lightning_next (GET) and memory.lightning_answer (POST) through
   * /api/memory/lightning. Fetches once on mount (unless `initial` is given), so a page load is
   * never held up by the deck's model call. Reusable: brain page, Projects, dashboard.
   *
   * `flat` (the dashboard, owner 2026-12-21): the question sits straight in the section it is in —
   * no box of its own inside the tile, no rounded frame round the line — and the AI's accent is the
   * Ask field's yellow mark with a small halo.
   */
  let {
    endpoint = '/api/memory/lightning',
    initial = null,
    flat = false,
  }: { endpoint?: string; initial?: LightningView | null; flat?: boolean } = $props()

  type Phase = { kind: 'loading' } | { kind: 'view'; view: LightningView } | { kind: 'error'; message: string }
  // svelte-ignore state_referenced_locally
  let phase = $state<Phase>(initial ? { kind: 'view', view: initial } : { kind: 'loading' })
  let answering = $state<LightningAnswer | null>(null)

  const LABELS: Record<LightningAnswer, () => string> = {
    done: m.lightning_answer_done,
    not_now: m.lightning_answer_not_now,
    drop: m.lightning_answer_drop,
    keep: m.lightning_answer_keep,
    yes: m.lightning_answer_yes,
    someday: m.lightning_answer_someday,
    finished: m.lightning_answer_finished,
  }

  async function settle(res: Response): Promise<void> {
    const body = (await res.json().catch(() => null)) as (LightningView & { error?: undefined }) | { error?: string } | null
    if (!res.ok || !body || 'error' in body) {
      phase = { kind: 'error', message: (body && 'error' in body && body.error) || m.lightning_error() }
      return
    }
    phase = { kind: 'view', view: body as LightningView }
  }

  async function load(): Promise<void> {
    phase = { kind: 'loading' }
    try {
      await settle(await fetch(endpoint))
    } catch {
      phase = { kind: 'error', message: m.lightning_error() }
    }
  }

  async function answer(cardId: string, value: LightningAnswer): Promise<void> {
    if (answering) return
    answering = value
    try {
      await settle(
        await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cardId, answer: value }),
        }),
      )
    } catch {
      phase = { kind: 'error', message: m.lightning_error() }
    } finally {
      answering = null
    }
  }

  onMount(() => {
    if (!initial) void load()
  })
</script>

<!-- The bolt on the Ask field's yellow mark (owner 2026-12-20: "just like Ask the company brain"). -->
{#snippet mark()}
  <span class="mark mark-yellow size-8 shrink-0 rounded-full {flat ? 'ai-glow' : ''}" aria-hidden="true" data-testid="lightning-mark">
    <Zap class="size-4" strokeWidth={2} />
  </span>
{/snippet}

{#if phase.kind === 'view' && phase.view.state !== 'card'}
  <!-- Quiet: the same yellow edge as the Ask pill, the line in it — or, flat, the mark and the line alone. -->
  <p
    class={flat
      ? 'flex min-h-8 items-center gap-2.5 text-sm text-muted-foreground'
      : 'ai-edge flex min-h-10 items-center gap-2.5 rounded-full py-1 pr-4 pl-1 text-sm text-muted-foreground'}
    data-flat={flat ? '' : undefined}
    data-testid="lightning-quiet"
  >
    {@render mark()}
    {phase.view.state === 'clear' ? m.lightning_clear() : m.lightning_limit()}
  </p>
{:else}
  <!-- The AI edge (owner 2026-12-20): the question is the AI's, so it wears the Ask field's yellow ring.
       Flat (owner 2026-12-21): no box of its own — the mark carries the AI's yellow. -->
  <section
    class={flat ? 'flex min-w-0 flex-col' : 'ai-edge rounded-2xl p-5'}
    aria-label={m.lightning_label()}
    aria-busy={phase.kind === 'loading' || answering !== null}
    data-flat={flat ? '' : undefined}
    data-testid="lightning-card"
  >
    <div class="flex items-center gap-2.5 text-[13px] font-medium text-foreground">
      {@render mark()}
      <span>{m.lightning_label()}</span>
      {#if phase.kind === 'view' && phase.view.state === 'card' && phase.view.remaining > 0}
        <span class="ml-auto font-normal text-muted-foreground tabular-nums">{m.lightning_remaining({ count: phase.view.remaining })}</span>
      {/if}
    </div>
    {#if phase.kind === 'loading'}
      <p class="mt-3 text-sm text-muted-foreground" data-testid="lightning-loading">{m.lightning_writing()}</p>
    {:else if phase.kind === 'error'}
      <p class="mt-3 text-sm text-destructive" role="alert" data-testid="lightning-error">{phase.message}</p>
      <button
        type="button"
        class="mt-2 text-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        onclick={() => void load()}>{m.lightning_try_again()}</button
      >
    {:else if phase.view.state === 'card'}
      {@const card = phase.view.card}
      <p class="mt-3 {flat ? 'text-base' : 'text-lg'} leading-snug text-foreground" data-testid="lightning-text">{card.text}</p>
      <p class="mt-1.5 text-sm text-muted-foreground">{card.why}</p>
      {#if card.suggestedStep}
        <p class="mt-1 text-sm text-muted-foreground">{m.lightning_suggested({ step: card.suggestedStep })}</p>
      {/if}
      <!-- The answers as buttons: the first one dark (the likely one), the rest light. -->
      <div class="mt-4 flex flex-wrap gap-2">
        {#each card.answers as value, i (value)}
          <Button
            variant={i === 0 ? 'default' : 'outline'}
            disabled={answering !== null}
            data-testid="lightning-answer-{value}"
            onclick={() => void answer(card.id, value)}>{LABELS[value]()}</Button
          >
        {/each}
      </div>
    {/if}
  </section>
{/if}
