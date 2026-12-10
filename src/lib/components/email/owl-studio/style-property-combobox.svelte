<script lang="ts">
  import { m } from '$lib/paraglide/messages.js'
  import SearchCombobox, { type ComboboxOption } from './search-combobox.svelte'

  /** The CSS property of one inline-style row (email-safe properties first). */
  let {
    value = $bindable(''),
    options = [],
    onchange,
  }: { value?: string; options?: readonly string[]; onchange?: () => void } = $props()

  const comboboxOptions = $derived(options.map((opt): ComboboxOption => ({ value: opt, label: opt })))
</script>

<SearchCombobox
  bind:value
  options={comboboxOptions}
  placeholder={m.email_owl_style_property()}
  label={m.email_owl_style_property()}
  class="w-32 shrink-0"
  mono
  onselect={() => onchange?.()}
/>
