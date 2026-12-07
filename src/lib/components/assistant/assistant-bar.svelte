<script lang="ts">
  import type { AssistantController } from './assistant-controller.svelte'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import PanelRightClose from '@lucide/svelte/icons/panel-right-close'
  import PanelRightOpen from '@lucide/svelte/icons/panel-right-open'
  import { onMount, tick } from 'svelte'
  import { goto } from '$app/navigation'
  import type { Pathname } from '$app/types'
  import type { QuickSearchEntry } from '$lib/kernel/search-tools'
  import { isSendKey, typesOnTouch } from '$lib/components/keys/enter-sends'
  import { m } from '$lib/paraglide/messages.js'
  import { appHref } from '$lib/shell/href'
  import { isApplePlatform, modKeyLabel } from '$lib/shell/shortcut-keys'
  import { dictateInto } from '$lib/voice/dictation-insert'
  import VoiceDictation from '$lib/voice/voice-dictation.svelte'
  import GrowingField from './growing-field.svelte'
  import MemoryBrain from './memory-brain.svelte'
  import MemoryToast from './memory-toast.svelte'
  import OneDoorChip from './one-door-chip.svelte'
  import SpotlightResults from './spotlight-results.svelte'
  import { SpotlightSearch } from './spotlight-search.svelte'

  /**
   * The shell's top bar (polish P-1): one field to ask the company's
   * assistant from any page. ⌘K / Ctrl+K focuses it from anywhere; Enter
   * opens the panel on the right with the answer streaming in.
   *
   * Spotlight (Contribute ccb12fab): at rest it is a pill in the top bar;
   * once it has focus (a click, ⌘K, a page's "Ask" button via focusBar) the
   * same field floats centred in the upper third over a dimmed page — a
   * modal dialog that keeps focus inside. Esc or a click on the page closes
   * it and gives focus back to where it came from; asking closes it and the
   * answer streams into the panel as before. Always the one input, so ⌘K,
   * focusBar() and the draft stay exactly as they were. Becoming active it
   * eases in (a short fade and settle, the page dims with it; wish 16732ac7),
   * and not at all for people who ask for reduced motion.
   *
   * The shortcut is ⌘K on Apple devices and Ctrl+K elsewhere (German: Strg+K);
   * the hint names the key of the platform the browser reports.
   *
   * Dictation (plan/shared-memory-voice-agent-tools.md §2): the mic sits in the pill next to
   * the field, the same control as Contribute. A tap opens the spotlight; while recording the
   * voice bar takes the field's row; Done puts the words in at the cursor and gives the field
   * focus back — the person reads, edits and presses Enter. Nothing is asked by itself.
   *
   * The one door (plan/concept-memory-one-door.md M1): Enter goes to memory.route_input first —
   * Jev decides; only a question or a reminder opens the panel. The chip under the pill says
   * what was filed and lets the person change it.
   *
   * Quick search (wish b932e322): as the person types, the spotlight lists the features,
   * modules and people that match (search.quick). ↑/↓ pick one and Enter opens it; with
   * nothing picked Enter asks as above.
   *
   * Line breaks: Shift+Enter (on touch: Enter, the button asks). The floating field grows with
   * the text; at rest the pill shows its first line. ↑/↓ move the cursor in a text of several lines.
   */
  let { assistant }: { assistant: AssistantController } = $props()

  let value = $state('')
  let inputEl = $state<HTMLTextAreaElement | undefined>(undefined)
  let dialogEl = $state<HTMLDivElement | undefined>(undefined)
  // Which modifier the hint names; decided in the browser (the server cannot know).
  let isMac = $state(false)
  let active = $state(false)
  /** A touch keyboard (known in the browser only): its Enter is a new line. */
  let touch = $state(false)
  /** The voice bar holds the row (recording, transcribing or saying why it can't). */
  let voiceActive = $state(false)
  /** The person put the cursor in the field (dictation goes there, else after the text). */
  let cursorPlaced = false
  /** Where focus was before the spotlight took it; it goes back there on close. */
  let returnTo: HTMLElement | null = null
  const search = new SpotlightSearch()
  const resultsId = 'assistant-spotlight-results'

  onMount(() => {
    touch = typesOnTouch()
    isMac = isApplePlatform(navigator as Navigator & { userAgentData?: { platform?: string } })
    assistant.barInput = inputEl ?? null
    return () => {
      if (assistant.barInput === inputEl) assistant.barInput = null
    }
  })

  function inside(node: EventTarget | null): boolean {
    return node instanceof Node && Boolean(dialogEl?.contains(node))
  }

  function onFocusIn(event: FocusEvent): void {
    if (active) return
    // The brain mark is a link to the Company brain (wish b3333130): focusing it on the way to a
    // click must not open the spotlight, whose layout jump would swallow the click.
    if (event.target instanceof HTMLAnchorElement) return
    const from = event.relatedTarget
    returnTo = from instanceof HTMLElement && !inside(from) ? from : null
    active = true
  }

  /** Focus left by other means (another window, the composer after asking): just close. */
  function onFocusOut(event: FocusEvent): void {
    if (inside(event.relatedTarget)) return
    close(false)
  }

  function close(restoreFocus: boolean): void {
    if (!active) return
    active = false
    const target = returnTo
    returnTo = null
    if (!restoreFocus) return
    if (target?.isConnected) target.focus()
    else inputEl?.blur()
  }

  /** The voice bar gave the row back: once the field is shown again it takes focus (a hidden one cannot). */
  async function focusField(): Promise<void> {
    await tick()
    inputEl?.focus({ preventScroll: true })
  }

  function ontranscript(text: string): void {
    if (!inputEl) throw new Error('assistant bar: the transcript arrived after the field went away')
    dictateInto(inputEl, text, cursorPlaced)
    cursorPlaced = true
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault()
    const text = value.trim()
    if (voiceActive || !text || assistant.chat.busy || assistant.door.busy) return
    value = ''
    search.clear()
    close(false)
    inputEl?.blur()
    // The one door: Jev routes first; only a question (or a reminder) opens the chat.
    void assistant.door.submit(text)
  }

  function openResult(entry: QuickSearchEntry): void {
    value = ''
    search.clear()
    close(false)
    inputEl?.blur()
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- appHref() is resolve() for a pathname held in data ($lib/shell/href)
    void goto(appHref(entry.href as Pathname))
  }

  /** ↑/↓ pick a search result; Enter on a picked one opens it instead of asking. */
  function onInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (search.results.length === 0 || value.includes('\n')) return
      event.preventDefault()
      search.move(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (!isSendKey(event)) return
    if (search.picked) {
      event.preventDefault()
      openResult(search.picked)
    } else if (!typesOnTouch()) {
      event.preventDefault()
      inputEl?.form?.requestSubmit()
    }
  }

  function onWindowKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      assistant.focusBar()
    }
  }

  function onDialogKeydown(event: KeyboardEvent): void {
    if (!active) return
    if (event.key === 'Escape') {
      // Handled here: the panel's own Esc (which closes the panel) leaves it alone.
      event.preventDefault()
      close(true)
      return
    }
    if (event.key !== 'Tab' || !dialogEl) return
    // Focus trap: Tab and Shift+Tab cycle through the dialog's own controls.
    const focusables = [
      ...dialogEl.querySelectorAll<HTMLElement>('textarea, button:not([disabled])'),
    ].filter((el) => el.checkVisibility())
    if (focusables.length === 0) return
    event.preventDefault()
    const at = focusables.indexOf(document.activeElement as HTMLElement)
    const next = (at + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length
    focusables[next].focus()
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if active}
  <!-- The dimmed page: a click anywhere on it closes the spotlight. Pressing it
       must not move focus first (that would close without giving focus back). -->
  <button
    type="button"
    tabindex="-1"
    aria-label={m.chat_close()}
    class="spotlight-dim fixed inset-0 z-[55] cursor-default bg-overlay/40 backdrop-blur-[2px]"
    onmousedown={(event) => event.preventDefault()}
    onclick={() => close(true)}
    data-testid="assistant-spotlight-backdrop"
  ></button>
{/if}

<!-- The ask pill on the frame: the brain on the website's yellow mark (a +1 per memory saved), the field, a ⌘K chip. -->
<div class="flex min-w-0 flex-1 items-center gap-2" data-testid="assistant-bar">
  <!-- The slot keeps the pill's room in the top bar while the field floats. -->
  <div class="relative flex h-10 min-w-0 flex-1">
    <div class="absolute top-full left-0 z-[54] mt-1 max-w-full">
      <OneDoorChip door={assistant.door} />
      <MemoryToast saved={assistant.chat.memorySaved} />
    </div>
    <div
      bind:this={dialogEl}
      role={active ? 'dialog' : undefined}
      aria-modal={active ? 'true' : undefined}
      aria-label={active ? m.chat_bar_ask_label() : undefined}
      class={active
        ? 'spotlight-in fixed inset-x-4 top-[18vh] z-[56] mx-auto flex min-h-14 max-w-2xl'
        : 'flex h-full min-w-0 flex-1'}
      onfocusin={onFocusIn}
      onfocusout={onFocusOut}
      onkeydown={onDialogKeydown}
      data-testid="assistant-spotlight"
    >
      <form
        class={[
          'ask-pill relative flex min-w-0 flex-1 transition-colors focus-within:ring-2 focus-within:ring-ring',
          active
            ? 'items-end gap-3 rounded-[1.75rem] py-2 pr-2 pl-2 shadow-2xl'
            : 'h-full items-center gap-2.5 rounded-full pr-1.5 pl-1 hover:bg-accent',
        ]}
        onsubmit={submit}
        role="search"
      >
        <MemoryBrain saved={assistant.chat.memorySaved} {active} />
        <GrowingField
          bind:ref={inputEl}
          bind:value
          maxLines={active ? 8 : 1}
          enterkeyhint={touch ? 'enter' : 'send'}
          autocomplete="off"
          placeholder={m.chat_bar_placeholder()}
          aria-label={m.chat_bar_ask_label()}
          aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
          data-testid="assistant-bar-input"
          onfocus={() => (cursorPlaced = true)}
          oninput={() => search.input(value)}
          onkeydown={onInputKeydown}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={active && search.results.length > 0}
          aria-controls={resultsId}
          aria-activedescendant={search.selected >= 0
            ? `${resultsId}-${search.selected}`
            : undefined}
          class={active ? 'text-base outline-none' : 'text-sm outline-none'}
          hidden={voiceActive}
        />
        <!-- At rest a press must not move focus first: that floats the spotlight away from
             under the pointer and the tap is lost. The tap records; the bar's Done button
             takes focus and opens the spotlight around it. -->
        <span
          role="presentation"
          class={[
            'flex items-center',
            voiceActive ? 'min-w-0 flex-1' : 'shrink-0',
            !active && 'pr-1',
          ]}
          onmousedown={(event) => {
            if (!active) event.preventDefault()
          }}
        >
          <VoiceDictation
            bind:active={voiceActive}
            testid="assistant-bar-voice"
            {ontranscript}
            onclose={() => void focusField()}
          />
        </span>
        {#if voiceActive}
          <!-- the voice bar holds the row: no Esc hint or Ask until the words are in -->
        {:else if active}
          <kbd
            class="chip chip-line pointer-events-none hidden shrink-0 text-muted-foreground sm:inline-flex"
            data-testid="assistant-spotlight-hint"
            aria-hidden="true">Esc</kbd
          >
          <button
            type="submit"
            class="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            aria-label={m.chat_bar_ask()}
            disabled={!value.trim() || assistant.chat.busy || assistant.door.busy}
            data-testid="assistant-spotlight-submit"
          >
            <ArrowUp class="size-5" aria-hidden="true" strokeWidth={2} />
          </button>
        {:else}
          <kbd
            class="chip chip-line pointer-events-none hidden shrink-0 text-muted-foreground sm:inline-flex"
            data-testid="assistant-bar-shortcut"
            aria-hidden="true">{modKeyLabel(isMac, m.shortcut_ctrl_key())} K</kbd
          >
        {/if}
        {#if active && !voiceActive}
          <SpotlightResults {search} listId={resultsId} onopen={openResult} />
        {/if}
      </form>
    </div>
  </div>
  <button
    type="button"
    class="flex size-10 shrink-0 items-center justify-center rounded-full bg-card text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    aria-label={assistant.open ? m.chat_panel_close() : m.chat_panel_open()}
    aria-expanded={assistant.open}
    aria-controls="assistant-panel"
    onclick={() => assistant.toggle()}
    data-testid="assistant-toggle"
  >
    {#if assistant.open}
      <PanelRightClose class="size-4" aria-hidden="true" strokeWidth={1.75} />
    {:else}
      <PanelRightOpen class="size-4" aria-hidden="true" strokeWidth={1.75} />
    {/if}
  </button>
</div>

<style>
  /* Restrained: a short fade with a slight settle, no bounce (owner taste). */
  .spotlight-in {
    animation: assistant-spotlight-in 180ms cubic-bezier(0.2, 0, 0, 1) both;
  }
  .spotlight-dim {
    animation: assistant-spotlight-dim 180ms ease-out both;
  }
  @keyframes -global-assistant-spotlight-in {
    from {
      opacity: 0;
      transform: translateY(-6px) scale(0.98);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @keyframes -global-assistant-spotlight-dim {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spotlight-in,
    .spotlight-dim {
      animation: none;
    }
  }
</style>
