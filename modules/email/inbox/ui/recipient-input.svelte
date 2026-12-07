<script lang="ts">
  import { Input } from '$lib/components/ui/input'
  import { m } from '$lib/paraglide/messages.js'
  import { applySuggestion, currentToken, type Suggestion } from './recipient-field'

  /**
   * A To / Cc / Bcc field with address autocomplete (wish: "autocomplete for
   * the email addresses"). The field stays one comma-separated text input (it
   * posts as before); typing asks `suggest` (the registry read
   * email.recipient_suggest) for the part after the last comma. ↑/↓ move,
   * Enter or Tab take the highlighted address, Esc closes, a click takes one.
   */
  let {
    id,
    name,
    value = $bindable(''),
    ref = $bindable(null),
    suggest,
    onpick,
    testid,
  }: {
    id: string
    name: string
    value?: string
    ref?: HTMLInputElement | null
    suggest: (query: string) => Promise<Suggestion[]>
    /** A suggestion was taken (the field changed without an input event). */
    onpick?: () => void
    testid: string
  } = $props()

  const DEBOUNCE_MS = 120
  let items = $state<Suggestion[]>([])
  let active = $state(-1)
  let timer: ReturnType<typeof setTimeout> | null = null
  let asked = 0
  const open = $derived(items.length > 0)
  const listId = $derived(`${id}-suggestions`)

  const SOURCES: Record<Suggestion['source'], () => string> = {
    member: m.email_inbox_recipient_member,
    contact: m.email_inbox_recipient_contact,
    history: m.email_inbox_recipient_history,
  }

  function close() {
    items = []
    active = -1
    asked++
  }

  function onInput() {
    if (timer) clearTimeout(timer)
    const query = currentToken(value)
    if (query === '') {
      close()
      return
    }
    const ticket = ++asked
    timer = setTimeout(async () => {
      const found = await suggest(query)
      if (ticket !== asked) return
      items = found
      active = found.length > 0 ? 0 : -1
    }, DEBOUNCE_MS)
  }

  function pick(s: Suggestion) {
    value = applySuggestion(value, s)
    close()
    onpick?.()
    ref?.focus()
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      active = (active + 1) % items.length
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      active = (active - 1 + items.length) % items.length
    } else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) {
      e.preventDefault()
      pick(items[active]!)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }
</script>

<div class="relative min-w-0 flex-1">
  <Input
    dictation={false}
    {id}
    {name}
    bind:ref
    bind:value
    autocomplete="off"
    class="h-8"
    role="combobox"
    aria-autocomplete="list"
    aria-expanded={open}
    aria-controls={listId}
    aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
    oninput={onInput}
    onkeydown={onKeydown}
    onblur={close}
    data-testid={testid}
  />
  {#if open}
    <ul
      id={listId}
      role="listbox"
      aria-label={m.email_inbox_recipient_suggestions()}
      class="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-lg"
      data-testid="{testid}-suggestions"
    >
      {#each items as s, i (s.address)}
        <li
          id="{listId}-{i}"
          role="option"
          aria-selected={i === active}
          class="flex cursor-pointer items-baseline gap-2 px-3 py-1.5 text-sm {i === active
            ? 'bg-accent text-accent-foreground'
            : ''}"
          onmousedown={(e) => {
            // Runs before the input loses focus, which would close the list.
            e.preventDefault()
            pick(s)
          }}
          onmouseenter={() => (active = i)}
        >
          <span class="min-w-0 truncate">
            {#if s.name}<span class="font-medium">{s.name}</span>
              <span class="text-muted-foreground">{s.address}</span>{:else}{s.address}{/if}
          </span>
          <span class="ml-auto shrink-0 text-xs text-muted-foreground">{SOURCES[s.source]()}</span>
        </li>
      {/each}
    </ul>
  {/if}
</div>
