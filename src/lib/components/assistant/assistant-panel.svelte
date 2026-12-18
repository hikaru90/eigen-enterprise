<script lang="ts">
  import type { AssistantController } from './assistant-controller.svelte'
  import type { AssistantTab } from './types'
  import SquarePen from '@lucide/svelte/icons/square-pen'
  import X from '@lucide/svelte/icons/x'
  import AiUsagePill from '$lib/components/ai-usage-pill.svelte'
  import { panelSlide } from '$lib/gestures/panel-slide'
  import { m } from '$lib/paraglide/messages.js'
  import ArtifactPanel from './artifact-panel.svelte'
  import AssistantActivity from './assistant-activity.svelte'
  import AssistantChatView from './assistant-chat-view.svelte'
  import AssistantHistory from './assistant-history.svelte'
  import { PANEL_MIN_WIDTH, panelMaxWidth } from './panel-width'

  /**
   * The assistant panel (polish P-1): docked on the right of the page on
   * desktop — resizable by dragging its left edge (or with the arrow keys on
   * the edge), collapsible — and a full-screen sheet on phones. It lives in
   * the shell, so the conversation survives client-side navigation.
   */
  let { assistant }: { assistant: AssistantController } = $props()

  const tabs: Array<{ id: AssistantTab; label: () => string }> = [
    { id: 'chat', label: () => m.chat_tab_chat() },
    { id: 'history', label: () => m.chat_tab_history() },
    { id: 'activity', label: () => m.chat_tab_activity() },
  ]
  /** One arrow-key press on the resize edge. */
  const KEY_STEP = 24
  const DESKTOP = '(min-width: 48rem)'

  let drag: { pointerId: number; startX: number; startWidth: number } | null = null
  let dragging = $state(false)
  // Mobile sheets are inline-styled (Contribute 5dd81a8a): the sheet geometry must
  // hold before the stylesheet lands and in the component-test harness, which
  // deliberately runs without Tailwind. Desktop docking stays in the classes.
  let desktop = $state(typeof window !== 'undefined' && window.matchMedia(DESKTOP).matches)
  const MOBILE_SHEET_STYLE = 'position: fixed; top: 0; bottom: 0; right: 0; width: min(26rem, 88vw); '
  let maxWidth = $state(
    typeof window === 'undefined' ? PANEL_MIN_WIDTH : panelMaxWidth(window.innerWidth),
  )

  function isDesktop(): boolean {
    return desktop
  }

  function isEditable(el: Element | null): boolean {
    if (!(el instanceof HTMLElement)) return false
    return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
  }

  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !assistant.open || event.defaultPrevented) return
    // Esc in a field leaves the field first; Esc elsewhere closes the panel.
    if (isEditable(document.activeElement)) return
    assistant.close()
  }

  function onWindowResize(): void {
    desktop = window.matchMedia(DESKTOP).matches
    maxWidth = panelMaxWidth(window.innerWidth)
    assistant.resizeTo(assistant.width)
  }

  // The drag follows the pointer on the window (not pointer capture), so it
  // keeps going over the page and the panel's own content.
  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return
    event.preventDefault()
    drag = { pointerId: event.pointerId, startX: event.clientX, startWidth: assistant.width }
    dragging = true
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return
    // The edge is on the left: moving left widens the panel.
    assistant.resizeTo(drag.startWidth + (drag.startX - event.clientX))
  }

  function onPointerUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return
    drag = null
    dragging = false
    assistant.commitWidth()
  }

  /** Double-click on the edge: the split goes back to the middle and stays there. */
  function onEdgeDoubleClick(event: MouseEvent): void {
    const area = (event.currentTarget as HTMLElement).closest('aside')?.parentElement
    if (area) assistant.splitInMiddle(area.clientWidth, true)
  }

  /** The panel opens split in the middle of the page area while no width was chosen (wish d553350c). */
  function splitOnOpen(node: HTMLElement): void {
    if (!assistant.widthChosen && isDesktop() && node.parentElement) {
      assistant.splitInMiddle(node.parentElement.clientWidth, false)
    }
  }

  function onEdgeKeydown(event: KeyboardEvent): void {
    const step = event.key === 'ArrowLeft' ? KEY_STEP : event.key === 'ArrowRight' ? -KEY_STEP : 0
    if (!step) return
    event.preventDefault()
    assistant.resizeTo(assistant.width + step)
    assistant.commitWidth()
  }

  function onTabKeydown(event: KeyboardEvent, index: number): void {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    event.preventDefault()
    const next = tabs[(index + delta + tabs.length) % tabs.length]
    assistant.selectTab(next.id)
    document.getElementById(`assistant-tab-${next.id}`)?.focus()
  }
</script>

<svelte:window
  onkeydown={onWindowKeydown}
  onresize={onWindowResize}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
/>

{#if assistant.open}
  <!-- The artifact the assistant is making, beside the chat (it docks to the panel's left). -->
  <ArtifactPanel panel={assistant.chat.artifact} />
  <aside
    id="assistant-panel"
    aria-label={m.chat_panel_label()}
    data-testid="assistant-panel"
    data-dragging={dragging ? 'true' : undefined}
    use:splitOnOpen
    style="--assistant-panel-w: {assistant.width}px{isDesktop() ? '' : `; ${MOBILE_SHEET_STYLE}`}"
    transition:panelSlide={{
      side: 'right',
      width: assistant.width,
      duration: 200,
      mode: isDesktop() ? 'dock' : 'fly',
      disabled: dragging,
    }}
    class="@container fixed inset-y-0 right-0 z-50 flex min-h-0 w-[min(26rem,88vw)] flex-col bg-background md:relative md:inset-auto md:z-auto md:w-[var(--assistant-panel-w)] md:shrink-0 md:border-l md:border-border"
  >
    <!-- The resize edge (desktop only): a focusable window splitter (WAI-ARIA), so the
         keyboard can resize too. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={m.chat_panel_resize()}
      aria-valuemin={PANEL_MIN_WIDTH}
      aria-valuemax={maxWidth}
      aria-valuenow={assistant.width}
      tabindex="0"
      data-testid="assistant-resize"
      title={m.chat_panel_resize_hint()}
      class="group absolute inset-y-0 -left-1.5 z-10 hidden w-3 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-[5px] after:w-px after:bg-transparent hover:after:bg-primary/40 focus-visible:after:bg-primary md:block"
      onpointerdown={onPointerDown}
      ondblclick={onEdgeDoubleClick}
      onkeydown={onEdgeKeydown}
    >
      <!-- The grip: shows the edge can be dragged. -->
      <span
        aria-hidden="true"
        class="absolute top-1/2 left-[3px] h-8 w-[5px] -translate-y-1/2 rounded-full bg-border transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary"
      ></span>
    </div>

    <header
      class="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2 pt-[env(safe-area-inset-top)]"
    >
      <div
        class="flex min-w-0 flex-1 items-center gap-0.5"
        role="tablist"
        aria-label={m.chat_panel_sections()}
      >
        {#each tabs as tab, i (tab.id)}
          {@const selected = assistant.tab === tab.id}
          <button
            type="button"
            role="tab"
            id="assistant-tab-{tab.id}"
            aria-selected={selected}
            aria-controls="assistant-tabpanel"
            tabindex={selected ? 0 : -1}
            data-testid="assistant-tab-{tab.id}"
            onclick={() => assistant.selectTab(tab.id)}
            onkeydown={(e) => onTabKeydown(e, i)}
            class="h-7 rounded-md px-2.5 text-[13px] outline-none focus-visible:ring-2 -ring
              {selected
              ? 'bg-primary/[0.08] font-medium text-foreground'
              : 'text-foreground/60 hover:bg-primary/[0.05] hover:text-foreground'}"
          >
            {tab.label()}
          </button>
        {/each}
      </div>
      {#if assistant.chat.usage}
        <!-- The person's AI use today (settings.my_ai_usage); the chat tab shows it when the panel is narrow. -->
        <AiUsagePill usage={assistant.chat.usage} testid="assistant-usage" class="hidden @sm:inline-flex" />
      {/if}
      <button
        type="button"
        class="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] text-foreground/70 outline-none hover:bg-primary/[0.06] hover:text-foreground focus-visible:ring-2 -ring"
        onclick={() => assistant.newConversation()}
        data-testid="assistant-new-conversation"
        title={m.chat_new_conversation()}
      >
        <SquarePen class="size-4" aria-hidden="true" strokeWidth={1.75} />
        <span class="hidden lg:inline">{m.chat_new_conversation()}</span>
        <span class="sr-only lg:hidden">{m.chat_new_conversation()}</span>
      </button>
      <button
        type="button"
        class="flex size-7 shrink-0 items-center justify-center rounded-md text-foreground/60 outline-none hover:bg-primary/[0.06] hover:text-foreground focus-visible:ring-2 -ring"
        aria-label={m.chat_panel_close()}
        onclick={() => assistant.close()}
        data-testid="assistant-close"
      >
        <X class="size-4" aria-hidden="true" strokeWidth={1.75} />
      </button>
    </header>

    <div
      id="assistant-tabpanel"
      role="tabpanel"
      aria-labelledby="assistant-tab-{assistant.tab}"
      class="flex min-h-0 flex-1 flex-col"
    >
      {#if assistant.tab === 'chat'}
        <AssistantChatView {assistant} />
      {:else if assistant.tab === 'history'}
        <AssistantHistory {assistant} />
      {:else}
        <AssistantActivity {assistant} />
      {/if}
    </div>
  </aside>
{/if}
