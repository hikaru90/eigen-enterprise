<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements'

  /**
   * The assistant's message field: one line at rest, growing with the text up to `maxLines`,
   * then scrolling. A hidden copy of the text sets the height, so it grows in every browser
   * and also follows text put in by code (dictation, editing a sent message, clearing).
   */
  let {
    value = $bindable(''),
    ref = $bindable(),
    maxLines = 8,
    class: className = '',
    hidden = false,
    ...rest
  }: Omit<HTMLTextareaAttributes, 'value' | 'class' | 'hidden' | 'rows'> & {
    value?: string
    ref?: HTMLTextAreaElement
    /** 1 keeps it a single, clipped line (the top bar at rest). */
    maxLines?: number
    /** Type size, padding and the outline (the pill around it shows the focus); applied to the field and its hidden copy alike. */
    class?: string
    hidden?: boolean
  } = $props()
</script>

<div
  class="grow-wrap"
  class:grow-hidden={hidden}
  class:grow-single={maxLines === 1}
  style="--max-lines: {maxLines}"
>
  <!-- The zero-width space gives a trailing empty line its height. -->
  <div class="grow-copy {className}" aria-hidden="true">{value + '​'}</div>
  <textarea
    bind:this={ref}
    bind:value
    rows="1"
    class="border-0 bg-transparent text-foreground placeholder:text-muted-foreground {className}"
    {...rest}></textarea>
</div>

<style>
  .grow-wrap {
    display: grid;
    min-width: 0;
    flex: 1 1 0%;
    align-self: center;
    line-height: 1.5rem;
  }
  .grow-hidden {
    display: none;
  }
  .grow-wrap > * {
    grid-area: 1 / 1;
    box-sizing: border-box;
    min-width: 0;
    width: 100%;
    margin: 0;
    max-height: calc(var(--max-lines) * 1.5rem);
    font-family: inherit;
    line-height: 1.5rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .grow-copy {
    visibility: hidden;
    overflow: hidden;
    pointer-events: none;
  }
  textarea {
    height: 100%;
    min-height: 1.5rem;
    padding-block: 0;
    border: 0;
    resize: none;
    overflow-y: auto;
  }
  .grow-single > * {
    overflow: hidden;
    white-space: pre;
  }
</style>
