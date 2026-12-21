<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { Snippet } from 'svelte'

  /**
   * A settings page's head (owner, 2026-12-20): the page's one h1, a line or
   * two under it, the page's main action on the right, a hairline below.
   * `before` sits above the title (a "← Back to …" link on a sub-page).
   */
  let {
    title,
    description,
    actions,
    before,
    testid = 'settings-header',
  }: {
    title: string
    /** Plain text, or a snippet when it carries markup (a bold address, a link). */
    description?: string | Snippet | null
    actions?: Snippet
    before?: Snippet
    testid?: string
  } = $props()
</script>

<header class="border-b border-border pb-6" data-testid={testid}>
  {#if before}<div class="mb-3">{@render before()}</div>{/if}
  <div class="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
    <div class="min-w-0 flex-1">
      <Heading level={1}>{title}</Heading>
      {#if typeof description === 'string'}
        <p class="mt-1.5 max-w-[75ch] text-sm text-muted-foreground" data-testid="{testid}-description">{description}</p>
      {:else if description}
        <div class="mt-1.5 max-w-[75ch] text-sm text-muted-foreground" data-testid="{testid}-description">
          {@render description()}
        </div>
      {/if}
    </div>
    {#if actions}
      <div class="flex shrink-0 flex-wrap items-center gap-2" data-testid="{testid}-actions">{@render actions()}</div>
    {/if}
  </div>
</header>
