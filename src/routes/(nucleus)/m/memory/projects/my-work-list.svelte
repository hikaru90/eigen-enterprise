<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- item hrefs come from memory.my_work (app paths, some with a #fragment) */
  import type { MyWorkResult, MyWorkSource } from '../../../../../lib/core-modules/memory/my-work-tools'
  import { resolve } from '$app/paths'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Projects › Tasks, first: everything assigned to me in one list (memory.my_work,
   * wish b3333130) — my tasks from my thoughts, tasks colleagues gave me, handover
   * entries, follow-ups and due reminders. Each row says where it comes from and
   * links there; the work itself is done on that page.
   */
  let { myWork }: { myWork: MyWorkResult } = $props()

  const SOURCE: Record<MyWorkSource, () => string> = {
    own: () => m.my_work_source_own(),
    assigned: () => m.my_work_source_assigned(),
    handover: () => m.my_work_source_handover(),
    follow_up: () => m.my_work_source_follow_up(),
    reminder: () => m.my_work_source_reminder(),
  }
  const day = (when: string | null) => (when ? when.slice(0, 10) : null)
</script>

<section class="flex flex-col gap-2" data-testid="my-work" aria-labelledby="my-work-title">
  <div class="flex items-baseline justify-between gap-3">
    <h2 id="my-work-title" class="text-base font-semibold text-foreground">{m.my_work_title()}</h2>
    <a
      href={resolve('/m/memory/reminders')}
      class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      data-testid="my-work-reminders">{m.my_work_manage_reminders()}</a
    >
  </div>
  {#if myWork.items.length === 0}
    <p class="text-sm text-muted-foreground">{m.my_work_empty()}</p>
  {:else}
    <ul class="flex flex-col divide-y divide-border rounded-lg border border-border">
      {#each myWork.items as item (`${item.source}:${item.id}`)}
        <li data-testid="my-work-row" data-source={item.source}>
          <a href={item.href} class="flex min-w-0 items-center gap-3 px-3 py-2 hover:bg-accent">
            <span class="min-w-0 flex-1 truncate text-sm text-foreground">{item.title}</span>
            <span class="shrink-0 text-xs text-muted-foreground">
              {SOURCE[item.source]()}{#if item.from}&ensp;·&ensp;{m.my_work_from({ from: item.from })}{/if}
            </span>
            {#if day(item.when)}
              <span class="shrink-0 text-xs text-muted-foreground tabular-nums">{day(item.when)}</span>
            {/if}
          </a>
        </li>
      {/each}
    </ul>
  {/if}
  {#each myWork.unavailable as u (u.source)}
    <p class="text-xs text-muted-foreground" data-testid="my-work-unavailable">
      {m.my_work_unavailable({ source: SOURCE[u.source]() })}
    </p>
  {/each}
</section>
