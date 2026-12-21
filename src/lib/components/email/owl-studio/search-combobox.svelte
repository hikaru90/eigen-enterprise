<script lang="ts" module>
  export type ComboboxOption = {
    value: string
    label: string
    /** Extra text included when filtering (e.g. the hex of a named brand colour). */
    keywords?: string
    swatch?: string
  }
</script>

<script lang="ts">
  import * as Item from '$lib/components/ui/item'
  import Check from '@lucide/svelte/icons/check'
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { cn } from '$lib/utils'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * A text field with a filtered option list (Owlery's SearchCombobox): type a value
   * or pick one. The field shows the committed value while closed and the query while open.
   * The list is a shadcn Popover anchored to the field (the one popover surface); the field keeps
   * focus and its own ↑/↓/Enter/Escape, and leaving it closes the list.
   */
  let {
    value = $bindable(''),
    options = [],
    placeholder = '',
    class: className = '',
    mono = false,
    label,
    onselect,
  }: {
    value?: string
    options?: ComboboxOption[]
    placeholder?: string
    class?: string
    mono?: boolean
    label: string
    onselect?: (value: string) => void
  } = $props()

  let open = $state(false)
  let query = $state('')
  let highlight = $state(0)
  /** The field and its toggle: the list floats under it, and a press on it is never "outside". */
  let anchor = $state<HTMLDivElement | null>(null)
  let inputEl = $state<HTMLInputElement | null>(null)
  const listId = `owl-cb-${Math.random().toString(36).slice(2, 9)}`

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => `${o.label} ${o.value} ${o.keywords ?? ''}`.toLowerCase().includes(q))
  })

  function openPanel() {
    if (open) return
    open = true
    query = value
    highlight = Math.max(0, filtered.findIndex((o) => o.value === value))
  }

  function closePanel() {
    open = false
  }

  function commit(next: string) {
    value = next
    query = next
    closePanel()
    onselect?.(next)
    inputEl?.blur()
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) openPanel()
      else highlight = Math.min(highlight + 1, filtered.length - 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) openPanel()
      else highlight = Math.max(highlight - 1, 0)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && filtered[highlight]) commit(filtered[highlight].value)
      else if (query.trim()) commit(query.trim())
    } else if (e.key === 'Escape') {
      e.preventDefault()
      query = value
      closePanel()
      inputEl?.blur()
    }
  }

  /** Leaving the field with a typed value commits it (a pick or Escape already settled the query). */
  function onBlur() {
    queueMicrotask(() => {
      const next = query.trim()
      closePanel()
      if (next && next !== value) {
        value = next
        query = next
        onselect?.(next)
      }
    })
  }
</script>

<div class={cn('relative min-w-0', className)}>
  <div bind:this={anchor} class="relative flex min-w-0 items-center">
    <input
      bind:this={inputEl}
      type="text"
      role="combobox"
      aria-label={label}
      aria-expanded={open}
      aria-controls={listId}
      autocomplete="off"
      spellcheck="false"
      value={open ? query : value}
      onfocus={openPanel}
      oninput={(e) => {
        const typed = e.currentTarget.value
        if (!open) openPanel()
        query = typed
        highlight = 0
      }}
      onkeydown={onKeydown}
      onblur={onBlur}
      {placeholder}
      class={cn(
        'h-7 w-full rounded-md border border-input bg-transparent ps-2 pe-7 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring',
        mono && 'font-mono',
      )}
    />
    <Button
      variant="ghost"
      size="xs"
      tabindex="-1"
      aria-label={m.email_owl_combobox_toggle()}
      class="absolute inset-y-0 end-0 text-muted-foreground hover:bg-transparent"
      onmousedown={(e) => e.preventDefault()}
      onclick={() => (open ? closePanel() : (inputEl?.focus(), openPanel()))}
    >
      <ChevronsUpDown class="opacity-60" />
    </Button>
  </div>

  <Popover.Root
    {open}
    onOpenChange={(next) => {
      if (!next) closePanel()
    }}
  >
    <!-- A press inside the list must not take focus from the field (its blur closes the list). -->
    <Popover.Content
      customAnchor={anchor}
      side="bottom"
      align="start"
      trapFocus={false}
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onmousedown={(e) => e.preventDefault()}
      class="w-(--bits-popover-anchor-width) min-w-[10rem] gap-0 p-1"
    >
      <ul id={listId} role="listbox" class="max-h-48 overflow-auto">
        {#if filtered.length === 0}
          <li class="px-2 py-1.5 text-xs text-muted-foreground">{m.email_owl_combobox_none()}</li>
        {:else}
          {#each filtered as opt, i (opt.value + opt.label)}
            <li role="presentation">
              <Item.Root size="xs" class="type-small text-left {i === highlight ? 'bg-muted' : ''}">
                {#snippet child({ props })}
                  <button
                    {...props}
                    type="button"
                    role="option"
                    aria-selected={opt.value === value}
                    onmousedown={(e) => e.preventDefault()}
                    onclick={() => commit(opt.value)}
                  >
                <Check class="size-3 shrink-0 {opt.value === value ? 'opacity-100' : 'opacity-0'}" />
                {#if opt.swatch}
                  <span class="size-4 shrink-0 rounded-sm border border-border" style:background-color={opt.swatch}></span>
                {/if}
                <span class="min-w-0 truncate">
                  <span class={mono ? 'font-mono' : ''}>{opt.label}</span>
                  {#if opt.label.toLowerCase() !== opt.value.toLowerCase()}
                    <span class="ms-1 text-muted-foreground">{opt.value}</span>
                  {/if}
                </span>
              </button>
                {/snippet}
              </Item.Root>
            </li>
          {/each}
        {/if}
      </ul>
    </Popover.Content>
  </Popover.Root>
</div>
