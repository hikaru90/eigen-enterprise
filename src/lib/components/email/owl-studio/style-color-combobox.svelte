<script lang="ts">
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { hexForColorInput, type BrandColorOption } from '../../../core-modules/email/platform/templates/owl/colors'
  import SearchCombobox, { type ComboboxOption } from './search-combobox.svelte'

  /** A colour value: the picker, a typed value or one of the brand's colours (swatches). */
  let {
    value = $bindable(''),
    options = [],
    fallback = '#000000',
    onchange,
  }: {
    value?: string
    options?: BrandColorOption[]
    fallback?: string
    onchange?: (value: string) => void
  } = $props()

  const pickerValue = $derived(hexForColorInput(value || fallback))
  const comboboxOptions = $derived(
    options.map((opt): ComboboxOption => ({ value: opt.value, label: opt.label, keywords: opt.value, swatch: opt.value })),
  )

  function pick(next: string) {
    value = next
    onchange?.(next)
  }
</script>

<div class="flex min-w-0 flex-1 flex-col gap-1">
  <div class="flex min-w-0 flex-1 gap-1">
    <input
      type="color"
      value={pickerValue}
      oninput={(e) => pick(e.currentTarget.value)}
      class="h-8 w-9 shrink-0 cursor-pointer rounded-(--button-radius) border-0 bg-card shadow-(--field-shadow) p-1"
      aria-label={m.email_owl_pick_color()}
    />
    <SearchCombobox
      bind:value
      options={comboboxOptions}
      placeholder={fallback}
      label={m.email_owl_color_value()}
      class="min-w-0 flex-1"
      mono
      onselect={(next) => onchange?.(next)}
    />
  </div>
  {#if options.length > 0}
    <div class="flex flex-wrap gap-1">
      {#each options as opt (opt.value + opt.label)}
        <Button
          variant="outline"
          size="icon-xs"
          title="{opt.label} ({opt.value})"
          aria-label="{opt.label} ({opt.value})"
          class={value.toLowerCase() === opt.value.toLowerCase() ? 'border-ring ring-1 ring-ring' : ''}
          style="background-color: {opt.value}"
          onclick={() => pick(opt.value)}
        ></Button>
      {/each}
    </div>
  {/if}
</div>
