<script lang="ts">
  import { page } from '$app/state'
  import { cn } from '$lib/utils.js'
  import { renderMarkdownToHtml } from '$lib/chat/render-markdown'

  type Tone = 'default' | 'user' | 'muted'

  type Props = {
    content: string
    tone?: Tone
    class?: string
  }

  let { content, tone = 'default', class: className = '' }: Props = $props()

  // Links into the app stay in this tab (client-side navigation keeps the shell); others open a new one.
  const html = $derived(renderMarkdownToHtml(content, { origin: page.url.origin }))
</script>

{#if html}
  <div
    class={cn(`chat-markdown chat-markdown--${tone} min-w-0 max-w-full wrap-break-word text-sm leading-relaxed`, className)}
  >
    <!-- eslint-disable-next-line svelte/no-at-html-tags -- HTML from renderMarkdownToHtml (sanitized) -->
    {@html html}
  </div>
{/if}

<style>
  .chat-markdown :global(p) {
    margin: 0.35em 0;
  }
  .chat-markdown :global(p:first-child) {
    margin-top: 0;
  }
  .chat-markdown :global(p:last-child) {
    margin-bottom: 0;
  }
  .chat-markdown :global(ul),
  .chat-markdown :global(ol) {
    margin: 0.35em 0;
    padding-left: 1.25rem;
  }
  .chat-markdown :global(ul) {
    list-style: disc;
  }
  .chat-markdown :global(ol) {
    list-style: decimal;
  }
  .chat-markdown :global(li)::marker {
    color: var(--muted-foreground);
  }
  .chat-markdown :global(li + li) {
    margin-top: 0.15em;
  }
  .chat-markdown :global(blockquote) {
    margin: 0.35em 0;
    padding-left: 0.75rem;
    border-left: 2px solid var(--border);
    color: var(--muted-foreground);
  }
  .chat-markdown :global(code) {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 0.9em;
    border-radius: 0.2rem;
    padding: 0.1em 0.3em;
    background: color-mix(in srgb, var(--foreground) 8%, transparent);
  }
  .chat-markdown :global(pre) {
    margin: 0.5em 0;
    overflow-x: auto;
    border-radius: 0.25rem;
    padding: 0.65rem 0.75rem;
    background: color-mix(in srgb, var(--foreground) 8%, transparent);
  }
  .chat-markdown :global(pre code) {
    padding: 0;
    background: transparent;
  }
  .chat-markdown :global(a) {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .chat-markdown :global(h1),
  .chat-markdown :global(h2),
  .chat-markdown :global(h3) {
    margin: 0.5em 0 0.25em;
    font-weight: 600;
    line-height: 1.3;
  }
  /* A kept password or key: what it is, never its value. */
  .chat-markdown :global(.chat-secret) {
    display: inline-flex;
    align-items: center;
    border-radius: 999px;
    padding: 0 0.5em;
    font-size: 0.92em;
    white-space: nowrap;
    background: color-mix(in srgb, var(--foreground) 8%, transparent);
  }
  /* What the person's bubble (a soft tint of the text colour) tints its own parts with. */
  .chat-markdown--user {
    --bubble-ink: var(--foreground);
  }
  .chat-markdown--user :global(a) {
    color: inherit;
  }
  .chat-markdown--user :global(code),
  .chat-markdown--user :global(pre) {
    background: color-mix(in srgb, var(--bubble-ink) 18%, transparent);
  }
  .chat-markdown--user :global(blockquote) {
    border-left-color: color-mix(in srgb, var(--bubble-ink) 40%, transparent);
    color: color-mix(in srgb, var(--bubble-ink) 75%, transparent);
  }
  .chat-markdown--muted {
    font-size: 0.8125rem;
    line-height: 1.5;
  }
  .chat-markdown--user :global(.chat-citation) {
    border-color: color-mix(in srgb, var(--bubble-ink) 35%, transparent);
    background: color-mix(in srgb, var(--bubble-ink) 14%, transparent);
    color: color-mix(in srgb, var(--bubble-ink) 72%, transparent);
  }
</style>
