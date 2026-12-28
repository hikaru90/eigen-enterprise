<script lang="ts">
  import Zap from '@lucide/svelte/icons/zap'
  import { onMount } from 'svelte'
  import { KeptRead, readJson } from '$lib/dashboard/kept-read.svelte'
  import type { LightningAnswer, LightningView } from '$lib/memory/lightning'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Lightning questions (wishes 2026-12-03 stream M, ported from eigenMesh "Now"): one quick
   * question about the person's own pile, answered in one tap; the answer's response is the next
   * card. A client of memory.lightning_next (GET) and memory.lightning_answer (POST) through
   * /api/memory/lightning. Reads after mount (unless `initial` is given), so a page load is
   * never held up by the deck's model call; with the tab's kept read (`kept`) a revisit shows the
   * current card at once. Reusable: brain page, Projects, dashboard.
   *
   * `flat` (the dashboard, owner 2026-12-21): the question sits straight in the section it is in —
   * no box of its own inside the tile, no rounded frame round the line — and the AI's accent is the
   * Ask field's yellow mark with a small halo.
   */
  let {
    endpoint = '/api/memory/lightning',
    initial = null,
    kept = null,
    flat = false,
  }: {
    endpoint?: string
    initial?: LightningView | null
    /** The tab's kept read (lib/dashboard/dashboard-reads.svelte.ts): a revisit shows the current card at once. */
    kept?: KeptRead<LightningView> | null
    flat?: boolean
  } = $props()

  type Phase = { kind: 'loading' } | { kind: 'view'; view: LightningView } | { kind: 'error'; message: string }
  // svelte-ignore state_referenced_locally
  const read = kept ?? new KeptRead<LightningView>(endpoint, undefined, initial)
  const phase = $derived<Phase>(
    read.error
      ? { kind: 'error', message: read.error.said ?? m.lightning_error() }
      : read.value
        ? { kind: 'view', view: read.value }
        : { kind: 'loading' },
  )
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

  // Flat: the room for a question is the same for every question (on a wide tile its answers at the bottom), while the next ones
  // are written and after the last one is answered, so answering never moves the page. Nothing to ask when the
  // page came in: just the line.
  const quietFromStart = read.value !== null && read.value.state !== 'card'

  const load = (): Promise<void> => read.refresh()

  async function answer(cardId: string, value: LightningAnswer): Promise<void> {
    if (answering) return
    answering = value
    try {
      const res = await fetch(read.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cardId, answer: value }),
      })
      // The answer's response is the next card: kept, so coming back shows it, not the answered one.
      const next = await readJson<LightningView>(res, `POST ${read.url}`)
      if ('failure' in next) read.fail(next.failure)
      else read.keep(next.value)
    } catch (err) {
      read.fail({ said: null, detail: `POST ${read.url} failed: ${err instanceof Error ? err.message : String(err)}` })
    } finally {
      answering = null
    }
  }

  onMount(() => {
    if (!initial) void read.ensure()
  })
</script>

<!-- The bolt on the Ask field's yellow mark (owner 2026-12-20: "just like Ask the company brain"). -->
{#snippet mark()}
  <span class="mark mark-yellow size-8 shrink-0 rounded-full {flat ? 'ai-glow' : ''}" aria-hidden="true" data-testid="lightning-mark">
    <Zap class="size-4" strokeWidth={2} />
  </span>
{/snippet}

{#if phase.kind === 'view' && phase.view.state !== 'card' && (!flat || quietFromStart)}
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
    class={flat ? 'flex min-h-67 min-w-0 flex-col @xl:min-h-43' : 'ai-edge rounded-2xl p-5'}
    aria-label={m.lightning_label()}
    aria-busy={phase.kind === 'loading' || answering !== null}
    data-flat={flat ? '' : undefined}
    data-testid="lightning-card"
  >
    <div class="flex items-center gap-2.5 type-label text-foreground">
      {@render mark()}
      <span>{m.lightning_label()}</span>
      {#if phase.kind === 'view' && phase.view.state === 'card' && phase.view.remaining > 0}
        <span class="ml-auto font-normal text-muted-foreground tabular-nums">{m.lightning_remaining({ count: phase.view.remaining })}</span>
      {/if}
    </div>
    {#if phase.kind === 'loading'}
      <p class="mt-3 text-sm text-muted-foreground" data-testid="lightning-loading">{m.lightning_writing()}</p>
      {#if flat}
        <div class="flex gap-2 pt-4 @xl:mt-auto" aria-hidden="true">
          {#each [0, 1, 2] as i (i)}<Skeleton class="h-8 w-20 bg-(--tiles-track)" />{/each}
        </div>
      {/if}
    {:else if phase.kind === 'error'}
      <p class="mt-3 text-sm text-destructive" role="alert" data-testid="lightning-error">{phase.message}</p>
      <button
        type="button"
        class="mt-2 text-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        onclick={() => void load()}>{m.lightning_try_again()}</button
      >
    {:else if phase.view.state === 'card'}
      {@const card = phase.view.card}
      <p class="mt-3 {flat ? 'type-section' : 'type-title'} text-foreground" data-testid="lightning-text">{card.text}</p>
      <p class="mt-1.5 text-sm text-muted-foreground">{card.why}</p>
      {#if card.suggestedStep}
        <p class="mt-1 text-sm text-muted-foreground">{m.lightning_suggested({ step: card.suggestedStep })}</p>
      {/if}
      <!-- The answers as buttons: the first one dark (the likely one), the rest light. -->
      <div class="{flat ? 'pt-4 @xl:mt-auto' : 'mt-4'} flex flex-wrap gap-2">
        {#each card.answers as value, i (value)}
          <Button
            variant={i === 0 ? 'default' : 'outline'}
            disabled={answering !== null}
            data-testid="lightning-answer-{value}"
            onclick={() => void answer(card.id, value)}>{LABELS[value]()}</Button
          >
        {/each}
      </div>
    {:else}
      <p class="mt-3 text-sm text-muted-foreground" data-testid="lightning-quiet">{phase.view.state === 'clear' ? m.lightning_clear() : m.lightning_limit()}</p>
    {/if}
  </section>
{/if}
