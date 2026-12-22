<script lang="ts">
  import X from '@lucide/svelte/icons/x'
  import Users from '@lucide/svelte/icons/users'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import * as Popover from '$lib/components/ui/popover'
  import { m } from '$lib/paraglide/messages.js'
  import {
    formatPerson,
    isBareAddress,
    isValidEntry,
    joinRecipients,
    nameOf,
    addressOf,
    splitRecipients,
    type Person,
    type Suggestion,
  } from './recipient-field'

  /**
   * A To / Cc / Bcc field as chips (wish 12-10: "how do I enter several
   * addresses?"). Each recipient is a chip with a remove ×; Enter, Tab, comma,
   * semicolon or space (after a full address) or a pasted list turns what is
   * typed into chips; a malformed address is a red chip. Typing asks `suggest`
   * (the registry read email.recipient_suggest) — colleagues first — and the
   * list also offers "Whole company" (↓ in an empty field shows it too), which expands into one chip per person
   * from `company` (the same read with company: true), so you see who gets it.
   * The field posts as before: one comma-separated value in a hidden input.
   * The list is a shadcn Popover anchored to the chips box (the one popover surface); the
   * field keeps focus and its own keys, and leaving it closes the list.
   */
  let {
    id,
    name,
    value = $bindable(''),
    ref = $bindable(null),
    suggest,
    company,
    onpick,
    testid,
  }: {
    id: string
    name: string
    value?: string
    ref?: HTMLInputElement | null
    suggest: (query: string) => Promise<Suggestion[]>
    /** Every person in the company, for "Whole company"; absent hides that entry. */
    company?: () => Promise<Person[]>
    /** The recipients changed without an input event (a chip added or removed). */
    onpick?: () => void
    testid: string
  } = $props()

  const DEBOUNCE_MS = 120
  // The field starts from the bound value once; afterwards the chips are the truth.
  let chips = $state<string[]>(splitRecipients(value))
  let typing = $state('')
  type Option = { kind: 'person'; s: Suggestion } | { kind: 'company' }
  let items = $state<Option[]>([])
  let active = $state(-1)
  let timer: ReturnType<typeof setTimeout> | null = null
  let asked = 0
  /** The chips box: the list floats under it, and a press on it (a chip's ×) is never "outside". */
  let anchor = $state<HTMLDivElement | null>(null)
  const open = $derived(items.length > 0)
  const listId = $derived(`${id}-suggestions`)

  const SOURCES: Record<Suggestion['source'], () => string> = {
    member: m.email_inbox_recipient_member,
    contact: m.email_inbox_recipient_contact,
    history: m.email_inbox_recipient_history,
  }

  function sync() {
    value = joinRecipients(chips, typing)
  }

  function addEntries(entries: string[]) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local dedupe set, never rendered
    const have = new Set(chips.map((c) => addressOf(c).toLowerCase()))
    const fresh: string[] = []
    for (const e of entries) {
      const key = addressOf(e).toLowerCase()
      if (have.has(key)) continue
      have.add(key)
      fresh.push(e)
    }
    if (fresh.length === 0) return
    chips = [...chips, ...fresh]
    onpick?.()
  }

  /** Turns what is typed into chips; returns whether anything was there. */
  function commitTyping(): boolean {
    const parts = splitRecipients(typing)
    typing = ''
    addEntries(parts)
    sync()
    return parts.length > 0
  }

  function remove(i: number) {
    chips = chips.filter((_, j) => j !== i)
    sync()
    onpick?.()
    ref?.focus()
  }

  function close() {
    items = []
    active = -1
    asked++
  }

  function withCompany(people: Suggestion[]): Option[] {
    const opts: Option[] = people.map((s) => ({ kind: 'person', s }))
    return company ? [...opts, { kind: 'company' }] : opts
  }

  function ask(query: string) {
    if (timer) clearTimeout(timer)
    const ticket = ++asked
    if (query === '') {
      // Nothing typed: offer "Whole company" without highlighting it, so Enter never picks it by accident.
      items = withCompany([])
      active = -1
      return
    }
    timer = setTimeout(async () => {
      const found = await suggest(query)
      if (ticket !== asked) return
      items = withCompany(found)
      // Highlight the first person only: with nobody found, Enter makes a chip of what was typed, never "Whole company".
      active = found.length > 0 ? 0 : -1
    }, DEBOUNCE_MS)
  }

  function onInput() {
    // A separator typed or pasted: everything before the last one becomes chips.
    const parts = splitRecipients(`${typing}\u0000`)
    if (parts.length > 1) {
      const last = parts.pop()!.replace('\u0000', '')
      typing = last
      addEntries(parts)
    }
    sync()
    ask(typing.trim())
  }

  async function pick(o: Option) {
    if (o.kind === 'person') addEntries([formatPerson(o.s)])
    else if (company) addEntries((await company()).map(formatPerson))
    typing = ''
    sync()
    close()
    ref?.focus()
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open && e.key === 'ArrowDown' && typing.trim() === '' && company) {
      // ↓ in an empty field offers "Whole company".
      e.preventDefault()
      ask('')
    } else if (open && e.key === 'ArrowDown') {
      e.preventDefault()
      active = (active + 1) % items.length
    } else if (open && e.key === 'ArrowUp') {
      e.preventDefault()
      active = (active - 1 + items.length) % items.length
    } else if ((e.key === 'Enter' || e.key === 'Tab') && open && active >= 0 && typing.trim() !== '') {
      e.preventDefault()
      void pick(items[active]!)
    } else if (e.key === 'Enter' && open && active >= 0 && items[active]!.kind === 'company') {
      e.preventDefault()
      void pick(items[active]!)
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      // Enter must not send the form; Tab still moves on once the chip is made.
      if (typing.trim() === '') return
      if (e.key === 'Enter') e.preventDefault()
      commitTyping()
      close()
    } else if (e.key === ' ' && isBareAddress(typing)) {
      e.preventDefault()
      commitTyping()
      close()
    } else if (e.key === 'Backspace' && typing === '' && chips.length > 0) {
      e.preventDefault()
      remove(chips.length - 1)
    }
  }

  function onBlur() {
    close()
    if (typing.trim() !== '') commitTyping()
  }
</script>

<div class="relative min-w-0 flex-1">
  <div
    bind:this={anchor}
    data-slot="recipients"
    class="flex min-h-8 w-full min-w-0 flex-wrap items-center gap-1 rounded-(--button-radius) border-0 bg-card px-1.5 py-1 text-sm shadow-(--field-shadow) focus-within:ring-2 focus-within:ring-ring"
    data-testid="{testid}-chips"
  >
    {#each chips as chip, i (chip)}
      {@const valid = isValidEntry(chip)}
      {@const label = nameOf(chip) ?? addressOf(chip)}
      <span
        class="inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs {valid
          ? 'bg-muted text-foreground'
          : 'bg-destructive/15 text-destructive ring-1 ring-destructive/40'}"
        title={valid ? addressOf(chip) : `${addressOf(chip)} — ${m.email_inbox_recipient_invalid()}`}
        data-testid="{testid}-chip"
        data-invalid={valid ? undefined : 'true'}
      >
        <span class="truncate">{label}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          class="shrink-0 hover:bg-foreground/10"
          aria-label={m.email_inbox_recipient_remove({ address: addressOf(chip) })}
          onclick={() => remove(i)}
        >
          <X class="size-3" aria-hidden="true" />
        </Button>
      </span>
    {/each}
    <Input
      {id}
      bind:ref
      bind:value={typing}
      type="text"
      autocomplete="off"
      placeholder={chips.length === 0 ? m.email_inbox_recipient_placeholder() : ''}
      dictation={false}
      class="h-6 min-w-32 flex-1 border-0 px-1 focus-visible:ring-0 dark:bg-transparent"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
      oninput={onInput}
      onkeydown={onKeydown}
      onblur={onBlur}
      data-testid={testid}
    />
  </div>
  <input type="hidden" {name} {value} />
  <Popover.Root
    {open}
    onOpenChange={(next) => {
      if (!next) close()
    }}
  >
    <!-- z-[70]: above the compose window (z-50) and any Dialog (z-[60]) the field sits in. -->
    <Popover.Content
      customAnchor={anchor}
      side="bottom"
      align="start"
      trapFocus={false}
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onmousedown={(e) => e.preventDefault()}
      class="z-[70] w-(--bits-popover-anchor-width) gap-0 p-1 text-sm"
    >
      <ul
        id={listId}
        role="listbox"
        aria-label={m.email_inbox_recipient_suggestions()}
        class="max-h-64 overflow-y-auto"
        data-testid="{testid}-suggestions"
      >
        {#each items as o, i (o.kind === 'person' ? o.s.address : '*company')}
          <li
            id="{listId}-{i}"
            role="option"
            aria-selected={i === active}
            class="flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 {i === active
              ? 'bg-muted'
              : ''} {o.kind === 'company' && i > 0 ? 'mt-1 border-t border-border' : ''}"
            onmousedown={(e) => {
              // Runs before the input loses focus, which would close the list.
              e.preventDefault()
              void pick(o)
            }}
            onmouseenter={() => (active = i)}
            data-testid={o.kind === 'company' ? `${testid}-company` : undefined}
          >
            {#if o.kind === 'person'}
              <span class="min-w-0 truncate">
                {#if o.s.name}<span class="font-medium">{o.s.name}</span>
                  <span class="text-muted-foreground">{o.s.address}</span>{:else}{o.s.address}{/if}
              </span>
              <span class="ml-auto shrink-0 text-xs text-muted-foreground">{SOURCES[o.s.source]()}</span>
            {:else}
              <span class="inline-flex min-w-0 items-center gap-2 font-medium"
                ><Users class="size-3 self-center" aria-hidden="true" />{m.email_inbox_recipient_company()}</span
              >
              <span class="ml-auto shrink-0 text-xs text-muted-foreground">{m.email_inbox_recipient_company_hint()}</span>
            {/if}
          </li>
        {/each}
      </ul>
    </Popover.Content>
  </Popover.Root>
</div>
