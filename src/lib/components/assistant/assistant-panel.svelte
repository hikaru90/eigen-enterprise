<script lang="ts">
  import type { AssistantController } from './assistant-controller.svelte'
  import type { AssistantTab } from './types'
  import SquarePen from '@lucide/svelte/icons/square-pen'
  import X from '@lucide/svelte/icons/x'
  import AiUsagePill from '$lib/components/ai-usage-pill.svelte'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import { Button } from '$lib/components/ui/button'
  import { onMount } from 'svelte'
  import { cubicOut } from 'svelte/easing'
  import type { TransitionConfig } from 'svelte/transition'
  import { afterNavigate } from '$app/navigation'
  import { motionDuration, panelSlide } from '$lib/gestures/panel-slide'
  import { m } from '$lib/paraglide/messages.js'
  import ArtifactPanel from './artifact-panel.svelte'
  import AssistantActivity from './assistant-activity.svelte'
  import AssistantChatView from './assistant-chat-view.svelte'
  import AssistantHistory from './assistant-history.svelte'
  import { PANEL_MIN_WIDTH, panelMaxWidth } from './panel-width'

  /**
   * The assistant panel (polish P-1): docked on the right of the page on
   * desktop — resizable by dragging its left edge (or with the arrow keys on
   * the edge), collapsible — and full screen on phones. It lives in
   * the shell, so the conversation survives client-side navigation.
   */
  let { assistant }: { assistant: AssistantController } = $props()

  const tabs: Array<{ id: AssistantTab; label: string }> = $derived([
    { id: 'chat', label: m.chat_tab_chat() },
    { id: 'history', label: m.chat_tab_history() },
    { id: 'activity', label: m.chat_tab_activity() },
  ])
  /** One arrow-key press on the resize edge. */
  const KEY_STEP = 24
  const DESKTOP = '(min-width: 48rem)'

  let drag: { pointerId: number; startX: number; startWidth: number } | null = null
  let dragging = $state(false)
  // Mobile sheets are inline-styled (Contribute 5dd81a8a): the sheet geometry must
  // hold before the stylesheet lands and in the component-test harness, which
  // deliberately runs without Tailwind. Desktop docking stays in the classes.
  let desktop = $state(typeof window !== 'undefined' && window.matchMedia(DESKTOP).matches)
  /** What the on-screen keyboard leaves of a phone's screen: the composer sits right above it. */
  let visible = $state<{ top: number; height: number } | null>(null)
  const mobileSheetStyle = $derived(
    `position: fixed; right: 0; width: 100%; ${visible ? `top: ${visible.top}px; height: ${visible.height}px` : 'top: 0; bottom: 0'}; `,
  )
  let maxWidth = $state(
    typeof window === 'undefined' ? PANEL_MIN_WIDTH : panelMaxWidth(window.innerWidth),
  )

  function measureVisible(): void {
    const view = window.visualViewport
    // Pinch-zoomed, the visible part says nothing about the keyboard.
    if (!view || view.scale > 1.01) return
    visible = { top: view.offsetTop, height: view.height }
  }

  onMount(() => {
    measureVisible()
    const view = window.visualViewport
    view?.addEventListener('resize', measureVisible)
    view?.addEventListener('scroll', measureVisible)
    return () => {
      view?.removeEventListener('resize', measureVisible)
      view?.removeEventListener('scroll', measureVisible)
    }
  })

  // On a phone the chat covers the page, so a link in a reply (or a page found from the field)
  // closes it to show where it led. A ?prefill= link opens the chat itself.
  afterNavigate(({ type, to }) => {
    if (type === 'enter' || isDesktop() || to?.url.searchParams.has('prefill')) return
    assistant.close()
  })

  /** The page goes out of focus with the sheet's slide; the class holds the end state (layout.css focus-scrim). */
  function scrimBlur(_node: Element): TransitionConfig {
    return {
      duration: motionDuration(260),
      easing: cubicOut,
      css: (t) => {
        const blur = `blur(${(18 * t).toFixed(2)}px) saturate(1.05)`
        return `opacity: ${t.toFixed(3)}; -webkit-backdrop-filter: ${blur}; backdrop-filter: ${blur};`
      },
    }
  }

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


  function onEdgeKeydown(event: KeyboardEvent): void {
    const step = event.key === 'ArrowLeft' ? KEY_STEP : event.key === 'ArrowRight' ? -KEY_STEP : 0
    if (!step) return
    event.preventDefault()
    assistant.resizeTo(assistant.width + step)
    assistant.commitWidth()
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
  {#if !desktop}
    <!-- Over the page (a phone, a narrow window) the chat gets the dialogs' blurred backdrop (owner
         2026-12-23); a tap on it closes the chat. Docked on desktop the page beside it stays usable. -->
    <button
      type="button"
      tabindex="-1"
      aria-label={m.chat_panel_close()}
      class="focus-scrim fixed inset-0 z-[49] cursor-default"
      transition:scrimBlur
      onclick={() => assistant.close()}
      data-testid="assistant-panel-backdrop"
    ></button>
  {/if}
  <aside
    id="assistant-panel"
    aria-label={m.chat_panel_label()}
    data-testid="assistant-panel"
    data-dragging={dragging ? 'true' : undefined}
    style="--assistant-panel-w: {assistant.width}px{isDesktop() ? '' : `; ${mobileSheetStyle}`}"
    transition:panelSlide={{
      side: 'right',
      width: assistant.width,
      duration: 200,
      mode: isDesktop() ? 'dock' : 'fly',
      disabled: dragging,
    }}
    class="@container fixed inset-y-0 right-0 z-50 flex min-h-0 w-full flex-col bg-background md:relative md:inset-auto md:z-auto md:w-[var(--assistant-panel-w)] md:shrink-0 md:border-l md:border-border"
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
      class="box-content flex h-12 min-w-0 shrink-0 flex-row items-center border-b border-border px-1 pt-[env(safe-area-inset-top)] @xs:gap-1 @xs:px-2"
    >
      <!-- The kit's one tab style (owner 2026-12-21); it moves with the arrow keys itself. -->
      <PillTabs
        {tabs}
        current={assistant.tab}
        role="tablist"
        label={m.chat_panel_sections()}
        tabTestId={(id) => `assistant-tab-${id}`}
        onselect={(id) => assistant.selectTab(id)}
        class="mr-auto shrink-0"
      />
      {#if assistant.chat.usage}
        <!-- The person's AI use today (settings.my_ai_usage); in a narrower panel it is only in the
             message field's options. Below 28rem it would push the close button off the edge (measured, German too). -->
        <AiUsagePill usage={assistant.chat.usage} testid="assistant-usage" class="hidden @md:inline-flex" />
      {/if}
      <Button
        variant="ghost"
        class="shrink-0 text-foreground/70"
        onclick={() => assistant.newConversation()}
        data-testid="assistant-new-conversation"
        title={m.chat_new_conversation()}
      >
        <SquarePen class="size-4" aria-hidden="true" strokeWidth={1.75} />
        <!-- The panel's own width decides (owner 2026-12-20: nothing may be cut off): the label only
             when the header has room for it next to the tabs, the usage pill and the close button. -->
        <span class="hidden @xl:inline">{m.chat_new_conversation()}</span>
        <span class="sr-only @xl:hidden">{m.chat_new_conversation()}</span>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="shrink-0 text-foreground/60"
        aria-label={m.chat_panel_close()}
        onclick={() => assistant.close()}
        data-testid="assistant-close"
      >
        <X class="size-4" aria-hidden="true" strokeWidth={1.75} />
      </Button>
    </header>

    <div
      id="assistant-tabpanel"
      role="tabpanel"
      aria-label={tabs.find((tab) => tab.id === assistant.tab)?.label}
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
