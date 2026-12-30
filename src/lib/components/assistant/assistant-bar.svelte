<script lang="ts">
  import type { AssistantController } from './assistant-controller.svelte'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import MessageCircle from '@lucide/svelte/icons/message-circle'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Kbd } from '$lib/components/ui/kbd'
  import { onMount, tick } from 'svelte'
  import { goto } from '$app/navigation'
  import type { Pathname } from '$app/types'
  import type { QuickSearchEntry } from '$lib/kernel/search-tools'
  import { isSendKey, typesOnTouch } from '$lib/components/keys/enter-sends'
  import { m } from '$lib/paraglide/messages.js'
  import { appHref } from '$lib/shell/href'
  import { isApplePlatform, modKeyLabel } from '$lib/shell/shortcut-keys'
  import ShimmerLabel from './shimmer-label.svelte'
  import { dictateInto } from '$lib/voice/dictation-insert'
  import VoiceDictation from '$lib/voice/voice-dictation.svelte'
  import AttachmentChip from './attachment-chip.svelte'
  import { ASSISTANT_ATTACHMENT_ACCEPT, assistantAttachmentLimitsText } from './attachments'
  import { busyStep, type BrainActivity, type BrainActivityKind } from './brain-activity'
  import GrowingField from './growing-field.svelte'
  import MemoryBrain from './memory-brain.svelte'
  import MemoryToast from './memory-toast.svelte'
  import { pastedImageFiles } from './pasted-images'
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
   * Asking here always starts a new conversation (owner 2026-12-23); continuing one is a reply in
   * the panel. On phones there is no spotlight: a tap on the field opens the full-screen chat with
   * the keyboard up (or the conversation the brain is still working on), so no Chat button.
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
   * Clef decides; a conversation (the default) or a reminder opens the panel, a quick note, task or
   * document is filed. "Start a chat" (⌘Enter / Ctrl+Enter) skips that and opens the chat. The chip under the pill says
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
  let formEl = $state<HTMLFormElement | null>(null)
  // Which modifier the hint names; decided in the browser (the server cannot know).
  let isMac = $state(false)
  let active = $state(false)
  /** A touch keyboard (known in the browser only): its Enter is a new line. */
  let touch = $state(false)
  /** A phone: the field is the door into the full-screen chat (known in the browser only). */
  let phone = $state(false)
  const PHONE = '(max-width: 47.99rem)'
  let fileInputEl = $state<HTMLInputElement | undefined>(undefined)
  /** The system's file dialog is open: the focus it takes must not close the spotlight. */
  let picking = false
  const files = $derived(assistant.barAttachments)
  const canAsk = $derived(
    !files.reading && !assistant.door.busy && (value.trim().length > 0 || files.ready.length > 0),
  )
  /** The voice bar holds the row (recording, transcribing or saying why it can't). */
  let voiceActive = $state(false)
  /** The person put the cursor in the field (dictation goes there, else after the text). */
  let cursorPlaced = false
  /** Where focus was before the spotlight took it; it goes back there on close. */
  let returnTo: HTMLElement | null = null
  const search = new SpotlightSearch()
  const resultsId = 'assistant-spotlight-results'

  /**
   * What the brain is doing, for the line over the empty field at rest (owner,
   * 2026-12-19): the one door sorting what was typed, then the chat's current step.
   */
  const SORTING: BrainActivity = { kind: 'sorting', at: 0 }
  const brainBusy = $derived(assistant.door.busy || assistant.chat.busy)
  const brainActivity = $derived(assistant.door.busy ? SORTING : assistant.chat.activity)
  const stepNames: Record<BrainActivityKind, () => string> = {
    thinking: () => m.brain_activity_thinking(),
    searching: () => m.brain_activity_searching(),
    reading: () => m.brain_activity_reading(),
    writing: () => m.brain_activity_writing(),
    sorting: () => m.brain_activity_sorting(),
    working: () => m.brain_activity_working(),
    waiting: () => m.brain_activity_waiting(),
    remembering: () => m.brain_activity_remembering(),
    cli: () => m.brain_activity_cli(),
    done: () => m.brain_activity_done(),
    error: () => m.brain_activity_error(),
  }
  /** The step's name while the brain works and the pill rests empty; null: the placeholder shows. */
  const stepLine = $derived.by(() => {
    if (!brainBusy || active || voiceActive || value) return null
    return stepNames[busyStep(brainActivity)]()
  })

  onMount(() => {
    touch = typesOnTouch()
    const phoneQuery = window.matchMedia(PHONE)
    const onPhoneChange = () => (phone = phoneQuery.matches)
    onPhoneChange()
    phoneQuery.addEventListener('change', onPhoneChange)
    isMac = isApplePlatform(navigator as Navigator & { userAgentData?: { platform?: string } })
    assistant.barInput = inputEl ?? null
    return () => {
      phoneQuery.removeEventListener('change', onPhoneChange)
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
    if (phone) {
      if (event.target === inputEl) void enterChat()
      return
    }
    const from = event.relatedTarget
    returnTo = from instanceof HTMLElement && !inside(from) ? from : null
    active = true
  }

  /** Phones: the words move into the chat's field, and so does the focus (the keyboard stays up). */
  async function enterChat(): Promise<void> {
    const text = value
    value = ''
    assistant.enterFromBar(text)
    await tick()
    assistant.composerInput?.focus({ preventScroll: true })
  }

  function pickFiles(): void {
    if (!fileInputEl) throw new Error('assistant bar: no file input to open')
    picking = true
    fileInputEl.click()
  }

  function picked(chosen: File[]): void {
    picking = false
    if (chosen.length > 0) void files.add(chosen)
    inputEl?.focus()
  }

  function onPaste(event: ClipboardEvent): void {
    const images = pastedImageFiles(event.clipboardData)
    if (images.length === 0) return
    event.preventDefault()
    void files.add(images)
  }

  /** Focus left by other means (another window, the composer after asking): just close. */
  function onFocusOut(event: FocusEvent): void {
    if (picking || inside(event.relatedTarget)) return
    close(false)
  }

  function close(restoreFocus: boolean): void {
    if (!active) return
    active = false
    picking = false
    const target = returnTo
    returnTo = null
    if (!restoreFocus) return
    if (target?.isConnected) target.focus()
    else inputEl?.blur()
  }

  /** The voice bar gave the row back: once the field is shown again it takes focus (a hidden one cannot). */
  async function focusField(): Promise<void> {
    // On a phone the transcript already took the words (and focus) into the chat.
    if (phone) return
    await tick()
    inputEl?.focus({ preventScroll: true })
  }

  function ontranscript(text: string): void {
    if (!inputEl) throw new Error('assistant bar: the transcript arrived after the field went away')
    dictateInto(inputEl, text, cursorPlaced)
    cursorPlaced = true
  }

  /** The words to send, with the spotlight put away; null while there is nothing to send. */
  function takeWords(): string | null {
    if (voiceActive || !canAsk) return null
    const text = value.trim()
    value = ''
    search.clear()
    close(false)
    inputEl?.blur()
    return text
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault()
    const text = takeWords()
    // The one door: Clef routes first; a quick thing is filed, everything else is a new conversation.
    if (text !== null) assistant.submitBar(text)
  }

  function startChat(): void {
    const text = takeWords()
    if (text !== null) assistant.startChatFromBar(text)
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
    if (search.arrow(event, value)) return
    if (!isSendKey(event)) return
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      startChat()
    } else if (search.picked) {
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
  <!-- The page behind goes out of focus (blurred under a light veil, not darkened: the calendar
       dialog's focus-scrim); a click anywhere on it closes the spotlight. Pressing it must not
       move focus first (that would close without giving focus back). -->
  <button
    type="button"
    tabindex="-1"
    aria-label={m.chat_close()}
    class="spotlight-dim focus-scrim fixed inset-0 z-[55] cursor-default"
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
      {#if !assistant.doorInPanel}<OneDoorChip door={assistant.door} />{/if}
      <MemoryToast saved={assistant.chat.memorySaved} />
    </div>
    <div
      bind:this={dialogEl}
      role={active ? 'dialog' : undefined}
      aria-modal={active ? 'true' : undefined}
      aria-label={active ? m.chat_bar_ask_label() : undefined}
      class={active
        ? 'spotlight-in fixed inset-x-4 top-[20vh] z-[56] mx-auto flex min-h-16 max-w-[44rem]'
        : 'flex h-full min-w-0 flex-1'}
      onfocusin={onFocusIn}
      onfocusout={onFocusOut}
      onkeydown={onDialogKeydown}
      data-testid="assistant-spotlight"
    >
      <form
        bind:this={formEl}
        class={[
          'ask-pill relative flex min-w-0 flex-1 transition-colors',
          active
            ? 'spotlight-surface flex-wrap items-end gap-3 rounded-[2rem] p-2.5'
            : 'h-full items-center gap-2.5 rounded-full pr-2 pl-1',
        ]}
        onsubmit={submit}
        role="search"
      >
        {#if active && (files.items.length > 0 || files.errors.length > 0)}
          <div class="flex basis-full flex-col gap-1.5 px-1.5 pt-1" data-testid="assistant-bar-files">
            {#if files.items.length > 0}
              <ul class="flex flex-wrap gap-1.5" aria-label={m.chat_files_to_send()}>
                {#each files.items as item (item.key)}
                  <AttachmentChip
                    name={item.name}
                    kind={item.status === 'ready' ? item.attachment.kind : null}
                    sizeBytes={item.sizeBytes}
                    reading={item.status === 'reading'}
                    onremove={() => {
                      files.remove(item.key)
                      inputEl?.focus()
                    }}
                    testid="assistant-bar-attachment"
                  />
                {/each}
              </ul>
            {/if}
            {#each files.errors as message, i (i)}
              <ErrorNotice
                class="text-xs"
                testid="assistant-bar-attachment-error"
                error={message}
                attempted="Attaching a file to a question for the company brain"
              />
            {/each}
          </div>
        {/if}
        <input
          bind:this={fileInputEl}
          type="file"
          multiple
          accept={ASSISTANT_ATTACHMENT_ACCEPT}
          class="hidden"
          tabindex="-1"
          aria-hidden="true"
          data-testid="assistant-bar-attach-input"
          onchange={(event) => {
            const chosen = [...(event.currentTarget.files ?? [])]
            event.currentTarget.value = ''
            picked(chosen)
          }}
          oncancel={() => picked([])}
        />
        <MemoryBrain saved={assistant.chat.memorySaved} {active} />
        {#if stepLine}
          <!-- Over the empty field at rest: what the brain is doing (the field keeps its place). -->
          <span
            class="pointer-events-none absolute inset-y-0 left-[2.875rem] flex items-center text-sm"
            aria-hidden="true"
          >
            <ShimmerLabel text={stepLine} testid="assistant-bar-step" />
          </span>
        {/if}
        <GrowingField
          bind:ref={inputEl}
          bind:value
          maxLines={active ? 8 : 1}
          enterkeyhint={touch ? 'enter' : 'send'}
          autocomplete="off"
          placeholder={stepLine ? '' : phone ? m.chat_bar_placeholder_short() : m.chat_bar_placeholder()}
          aria-label={m.chat_bar_ask_label()}
          aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
          data-testid="assistant-bar-input"
          onfocus={() => (cursorPlaced = true)}
          oninput={() => search.input(value)}
          onkeydown={onInputKeydown}
          onpaste={onPaste}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={active && search.results.length > 0}
          aria-controls={resultsId}
          aria-activedescendant={search.selected >= 0
            ? `${resultsId}-${search.selected}`
            : undefined}
          class="outline-hidden {active ? 'type-section' : 'type-body'}"
          hidden={voiceActive}
        />
        {#if active && !voiceActive}
          <span class="flex h-12 shrink-0 items-center">
            <Button
              variant="ghost"
              size="icon"
              class="text-muted-foreground"
              aria-label={m.chat_attach_files()}
              title={m.chat_attach_files_title({ limits: assistantAttachmentLimitsText() })}
              onmousedown={(event: MouseEvent) => event.preventDefault()}
              onclick={pickFiles}
              data-testid="assistant-bar-attach"
            >
              <Paperclip aria-hidden="true" strokeWidth={1.75} />
            </Button>
          </span>
        {/if}
        <!-- At rest a press must not move focus first: that floats the spotlight away from
             under the pointer and the tap is lost. The tap records; the bar's Done button
             takes focus and opens the spotlight around it. -->
        <span
          role="presentation"
          class={[
            'flex items-center',
            voiceActive ? 'min-w-0 flex-1' : 'shrink-0',
            active ? 'h-12' : 'pr-1',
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
          <!-- Every control sits in a row as tall as the brain and the Ask button, centred in
               it; when the text grows to several lines they stay on its last line. -->
          <span class="hidden h-12 shrink-0 items-center sm:flex">
            <Kbd data-testid="assistant-spotlight-hint" aria-hidden="true">Esc</Kbd>
          </span>
          <span class="flex h-12 shrink-0 items-center gap-2">
            <Button
              variant="outline"
              disabled={!canAsk}
              title="{modKeyLabel(isMac, m.shortcut_ctrl_key())} ↵"
              aria-keyshortcuts={isMac ? 'Meta+Enter' : 'Control+Enter'}
              onclick={startChat}
              data-testid="assistant-spotlight-chat"
            >
              <MessageCircle aria-hidden="true" strokeWidth={1.75} />
              {m.one_door_route_question()}
            </Button>
            <Button
              type="submit"
              size="icon"
              class="shrink-0"
              aria-label={m.chat_bar_ask()}
              disabled={!canAsk}
              data-testid="assistant-spotlight-submit"
            >
              <ArrowUp aria-hidden="true" strokeWidth={2} />
            </Button>
          </span>
        {:else}
          <Kbd class="hidden shrink-0 sm:inline-flex" data-testid="assistant-bar-shortcut" aria-hidden="true"
            >{modKeyLabel(isMac, m.shortcut_ctrl_key())} K</Kbd
          >
        {/if}
        {#if active && !voiceActive}
          <SpotlightResults {search} listId={resultsId} anchor={formEl} onopen={openResult} />
        {/if}
      </form>
    </div>
  </div>
</div>

<style>
  /* Opening is the calendar dialog's motion (layout.css focus-panel / focus-scrim,
     docs/design/focus-blur-motion.md): the page behind blurs under a light veil while the
     field condenses out of that blur. Only opacity, transform and filter animate. */
  .spotlight-in {
    transform-origin: 50% 35%;
    animation: assistant-spotlight-in 420ms cubic-bezier(0.16, 1, 0.3, 1) 60ms both;
  }
  .spotlight-dim {
    animation: assistant-spotlight-dim 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
  /* A quiet edge instead of a focus ring: a hairline and a soft, wide shadow. */
  .spotlight-surface {
    box-shadow:
      0 0 0 1px color-mix(in oklab, var(--foreground) 7%, transparent),
      0 2px 6px -2px color-mix(in oklab, var(--foreground) 10%, transparent),
      0 28px 64px -18px color-mix(in oklab, var(--foreground) 28%, transparent);
  }
  @keyframes -global-assistant-spotlight-in {
    from {
      opacity: 0;
      transform: translateY(-12px) scale(0.92);
      filter: blur(8px);
    }
  }
  @keyframes -global-assistant-spotlight-dim {
    from {
      background-color: transparent;
      -webkit-backdrop-filter: blur(0px) saturate(1);
      backdrop-filter: blur(0px) saturate(1);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spotlight-in,
    .spotlight-dim {
      animation: none;
    }
  }
</style>
