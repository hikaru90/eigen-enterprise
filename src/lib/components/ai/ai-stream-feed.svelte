<script lang="ts">
  import type { AiFeedLine } from '$lib/ai/stream-feed'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The live feed of the builder's AI (Owlery's AiStreamFeed, on eigenEnterprise's UI kit): the
   * person's request, each step, the system prompt and context (collapsed), the model's text as
   * it is written, and the status or error underneath.
   */
  let {
    lines = [],
    busy = false,
    status = '',
    error = null,
    emptyLabel = '',
    class: className = '',
  }: {
    lines?: AiFeedLine[]
    busy?: boolean
    status?: string
    error?: string | null
    emptyLabel?: string
    class?: string
  } = $props()

  /** Keeps the newest line in view as the feed grows (DOM only, no state). */
  function followBottom(node: HTMLElement) {
    void lines.length
    void lines.at(-1)?.label
    requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight
    })
  }
</script>

<div class="flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-muted/30 {className}" data-testid="ai-stream-feed">
  <div {@attach followBottom} class="max-h-80 min-h-40 flex-1 space-y-1.5 overflow-y-auto px-3 py-2 font-mono text-xs" aria-live="polite">
    {#if lines.length === 0}
      <p class="text-muted-foreground">{busy ? status || m.email_ai_starting() : emptyLabel || m.email_ai_feed_empty()}</p>
    {/if}
    {#each lines as line (line.id)}
      {#if line.kind === 'user'}
        <p class="font-sans whitespace-pre-wrap text-foreground"><span class="opacity-70">{m.email_ai_you()} </span>{line.label}</p>
      {:else if line.kind === 'step'}
        <p class="text-muted-foreground">{line.label}</p>
      {:else if line.kind === 'system' || line.kind === 'context'}
        <details class="rounded border border-border bg-background px-2 py-1">
          <summary class="cursor-pointer font-sans text-foreground">{line.kind === 'system' ? m.email_ai_system_prompt() : m.email_ai_context()}</summary>
          <pre class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap text-muted-foreground">{line.label}</pre>
        </details>
      {:else if line.kind === 'thinking'}
        <p class="whitespace-pre-wrap text-muted-foreground italic">{line.label}</p>
      {:else if line.kind === 'text'}
        <p class="whitespace-pre-wrap break-all text-foreground">{line.label}</p>
      {:else if line.kind === 'error'}
        <p class="text-destructive">{line.label}</p>
      {:else}
        <p class={line.error ? 'text-destructive' : 'text-foreground'}>
          <span class="opacity-70">{line.pending ? '…' : '✓'}</span>
          {line.label}{#if line.detail}<span class="text-muted-foreground"> — {line.detail}</span>{/if}
        </p>
      {/if}
    {/each}
  </div>
  {#if error || status}
    <div class="border-t border-border px-3 py-2 text-xs">
      {#if error}<p class="text-destructive" role="alert">{error}</p>{:else}<p class="text-muted-foreground">{status}</p>{/if}
    </div>
  {/if}
</div>
