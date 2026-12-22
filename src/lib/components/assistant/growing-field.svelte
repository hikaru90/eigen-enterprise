<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements'
  import { Textarea } from '$lib/components/ui/textarea'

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
    /** Type size and padding, on the wrapper: the field and its hidden copy inherit the type, so both wrap alike. */
    class?: string
    hidden?: boolean
  } = $props()
</script>

<div
  class="grow-wrap {className}"
  class:grow-hidden={hidden}
  class:grow-single={maxLines === 1}
  style="--max-lines: {maxLines}"
>
  <!-- The zero-width space gives a trailing empty line its height. -->
  <div class="grow-copy" aria-hidden="true">{value + '​'}</div>
  <!-- The two share one grid cell, so the copy's height is the field's; the frame, padding and focus
       ring are the pill's around it (see the styles). The mic sits in the composer's own row. -->
  <Textarea bind:ref={() => ref ?? null, (el) => (ref = el ?? undefined)} bind:value rows={1} dictation={false} {...rest} />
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
  .grow-wrap > :global(*) {
    grid-area: 1 / 1;
    box-sizing: border-box;
    min-width: 0;
    width: 100%;
    margin: 0;
    max-height: calc(var(--max-lines) * 1.5rem);
    font: inherit;
    line-height: 1.5rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .grow-copy {
    visibility: hidden;
    overflow: hidden;
    pointer-events: none;
  }
  /* The kit's field without its frame: the pill around it is the field one sees. */
  .grow-wrap > :global(textarea) {
    field-sizing: fixed;
    height: 100%;
    min-height: 1.5rem;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    resize: none;
    overflow-y: auto;
  }
  .grow-single > :global(*),
  .grow-wrap.grow-single > :global(textarea) {
    overflow: hidden;
    white-space: pre;
  }
</style>
