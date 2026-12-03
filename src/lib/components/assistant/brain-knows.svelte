<script lang="ts">
  import { resolve } from '$app/paths'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * "Your Brain knows 1,200 decisions" (board request): a quiet retention line
   * on the assistant page. `count` is the decisions in the viewer's own Memory
   * (src/lib/server/memory/known-decisions.ts — the LLM's typed `decision`
   * category, archived ones left out); it links to "What the brain knows",
   * Memory's list of what the brain took in (plan/concept-memory-one-door.md
   * §2.2). The module root /m/memory lands on Tasks, which don't list them.
   * The number uses the viewer's locale grouping, like the app's dates.
   */
  let { count }: { count: number } = $props()

  const numberFormat = new Intl.NumberFormat()
  const text = $derived(
    count === 0
      ? m.brain_knows_none()
      : count === 1
        ? m.brain_knows_one({ count: numberFormat.format(count) })
        : m.brain_knows_many({ count: numberFormat.format(count) }),
  )
</script>

<a
  href={resolve('/m/memory/capture')}
  class="mt-3 inline-flex w-fit max-w-full rounded-sm text-sm text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
  data-testid="brain-knows">{text}</a
>
