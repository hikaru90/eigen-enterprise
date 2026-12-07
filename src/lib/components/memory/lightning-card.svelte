<script lang="ts">
  import { onMount } from 'svelte'
  import type { LightningAnswer, LightningView } from '$lib/memory/lightning'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Lightning questions (wishes 2026-12-03 stream M, ported from eigenMesh "Now"): one quick
   * question about the person's own pile, answered in one tap; the answer's response is the next
   * card. A client of memory.lightning_next (GET) and memory.lightning_answer (POST) through
   * /api/memory/lightning. Fetches once on mount (unless `initial` is given), so a page load is
   * never held up by the deck's model call. Reusable: brain page, Projects, dashboard.
   */
  let { endpoint = '/api/memory/lightning', initial = null }: { endpoint?: string; initial?: LightningView | null } = $props()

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

{#snippet mark()}
  <span class="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-(--mark-memory)" aria-hidden="true">
    <svg viewBox="0 0 12 12" class="size-2.5" fill="none" stroke="#111" stroke-width="1" stroke-linejoin="round">
      <path d="M6.6 1.5 3 6.6h2.6L5 10.5l4-5.4H6.3z" />
    </svg>
  </span>
{/snippet}

{#if phase.kind === 'view' && phase.view.state !== 'card'}
  <p class="flex items-center gap-2 text-sm text-muted-foreground" data-testid="lightning-quiet">
    {@render mark()}
    {phase.view.state === 'clear' ? m.lightning_clear() : m.lightning_limit()}
  </p>
{:else}
  <section
    class="rounded-2xl border border-border px-5 py-4"
    aria-label={m.lightning_label()}
    aria-busy={phase.kind === 'loading' || answering !== null}
    data-testid="lightning-card"
  >
    <div class="flex items-center gap-2 text-xs text-muted-foreground">
      {@render mark()}
      <span>{m.lightning_label()}</span>
      {#if phase.kind === 'view' && phase.view.state === 'card' && phase.view.remaining > 0}
        <span class="ml-auto tabular-nums">{m.lightning_remaining({ count: phase.view.remaining })}</span>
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
      <p class="mt-3 text-lg leading-snug text-foreground" data-testid="lightning-text">{card.text}</p>
      <p class="mt-1 text-sm text-muted-foreground">{card.why}</p>
      {#if card.suggestedStep}
        <p class="mt-1 text-sm text-muted-foreground">{m.lightning_suggested({ step: card.suggestedStep })}</p>
      {/if}
      <div class="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {#each card.answers as value, i (value)}
          <button
            type="button"
            class="underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 {i === 0
              ? 'font-medium text-foreground'
              : 'text-muted-foreground hover:text-foreground'}"
            disabled={answering !== null}
            data-testid="lightning-answer-{value}"
            onclick={() => void answer(card.id, value)}>{LABELS[value]()}</button
          >
        {/each}
      </div>
    {/if}
  </section>
{/if}
