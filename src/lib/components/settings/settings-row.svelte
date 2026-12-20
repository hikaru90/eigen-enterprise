<script lang="ts">
  import type { Snippet } from 'svelte'

  /**
   * One row in a SettingsRows block: what it is on the left, its control on
   * the right; `children` is anything that belongs under the row (a notice,
   * an error, a sub-form) at full width.
   */
  let {
    title,
    help,
    control,
    testid,
    children,
  }: {
    title: string | Snippet
    help?: string | Snippet | null
    control?: Snippet
    testid?: string
    children?: Snippet
  } = $props()
</script>

<div class="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4" data-testid={testid}>
  <div class="min-w-0 flex-1 basis-64">
    <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
      {#if typeof title === 'string'}{title}{:else}{@render title()}{/if}
    </div>
    {#if typeof help === 'string'}
      <p class="mt-0.5 text-[13px] text-muted-foreground">{help}</p>
    {:else if help}
      <div class="mt-0.5 text-[13px] text-muted-foreground">{@render help()}</div>
    {/if}
  </div>
  {#if control}<div class="flex shrink-0 flex-wrap items-center gap-2">{@render control()}</div>{/if}
  {#if children}<div class="w-full min-w-0">{@render children()}</div>{/if}
</div>
