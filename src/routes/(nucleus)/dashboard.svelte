<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- inbox hrefs are server-built app paths, opened through appHref() */
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import Check from '@lucide/svelte/icons/check'
  import Eye from '@lucide/svelte/icons/eye'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import GripVertical from '@lucide/svelte/icons/grip-vertical'
  import Settings2 from '@lucide/svelte/icons/settings-2'
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import { enhance } from '$app/forms'
  import { afterNavigate, invalidateAll } from '$app/navigation'
  import { tick } from 'svelte'
  import { resolve } from '$app/paths'
  import { canOpen, type Capabilities } from '$lib/access/capabilities'
  import { postApprovalDecision, type ApprovalDecision } from '$lib/chat/approvals-client'
  import { assistantIfOn } from '$lib/components/assistant/context'
  import DashboardQuestionsCard from '$lib/components/dashboard-questions-card.svelte'
  import BrainSlot from '$lib/components/dashboard/brain-slot.svelte'
  import PatternsCard from '$lib/components/dashboard/patterns-card.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { statusLabel, triggerLabel } from '$lib/coworkers/run-format'
  import { moduleNoticeId, type DoneKind } from '$lib/dashboard/needs-you-done'
  import { isSection, moveSection, placeSection, SECTION_FOCUS_PARAM, SECTION_MODULE, SECTION_WIDTHS, sectionLayout, sectionWidth, type SectionId, type SectionPrefs, type SectionWidth } from '$lib/dashboard/sections'
  import { metaLine, updateLine } from '$lib/memory/assigned-task-format'
  import { dueLine } from '$lib/memory/reminder-format'
  import { m } from '$lib/paraglide/messages.js'
  import type { Dashboard } from '$lib/server/overview/dashboard'
  import { appHref } from '$lib/shell/href'
  import type { Pathname } from '$app/types'
  import { iconFor } from '$lib/shell/module-icon'
  import ThemeSwitch from '$lib/theme/theme-switch.svelte'

  /**
   * The dashboard at `/` is the person's inbox (wish 57d4249f): what they missed and what needs
   * them, one section per sidebar entry — Needs you, Messages, AI co-workers, Calls, Today,
   * Email, Drive, Company brain — each shown only while its module is on, each with a clear
   * empty line (Today shows nothing on a free day). The sections come from dashboard.inbox;
   * each person hides/shows and reorders them (dashboard.set_sections, saved per person).
   * Switching modules on or off is not here: that is Settings → Plugins, admins only.
   */
  let {
    dashboard,
    greetingName,
    companyName,
    capabilities,
    providerMissing,
    mailMissing,
    saveSections,
    brainLive = false,
  }: {
    dashboard: Dashboard
    greetingName: string | null
    companyName: string | null
    /** The shell's capability set (who may manage plugins, …). */
    capabilities: Capabilities
    /** The company's AI provider is not connected: the assistant cannot work until it is. */
    providerMissing: boolean
    /** An admin, and the company has no sender yet: sign-in codes and mail can't go out. */
    mailMissing: boolean
    /** Saves the whole section choice (dashboard.set_sections); a rejection undoes the change. */
    saveSections: (prefs: SectionPrefs) => Promise<void>
    /** Loads the brain's lightning question + patterns in the Company brain section (off in harnesses). */
    brainLive?: boolean
  } = $props()

  // The board shows the person's choice at once; the saved choice catches up behind it.
  // A newer saved choice (a background read: changed on another device) replaces it.
  let prefs = $derived<SectionPrefs>(dashboard.sections)
  let customizing = $state(false)
  let sectionsError = $state<string | null>(null)

  async function changeSections(next: SectionPrefs): Promise<void> {
    const before = prefs
    prefs = next
    sectionsError = null
    try {
      await saveSections(next)
    } catch (err) {
      prefs = before
      sectionsError = `${m.dashboard_sections_error()} ${err instanceof Error ? err.message : String(err)}`
    }
  }
  const toggleSection = (id: SectionId) =>
    changeSections({
      ...prefs,
      hidden: prefs.hidden.includes(id) ? prefs.hidden.filter((h) => h !== id) : [...prefs.hidden, id],
    })
  const move = (id: SectionId, step: -1 | 1) =>
    changeSections({ ...prefs, order: moveSection(prefs, id, step, customizable.map((s) => s.id)) })

  // Wishes cf0d7b5d / 2508e9b0: a drag handle and a width menu on every section's heading.
  // Each change is saved like Customize's (the whole choice through dashboard.set_sections).
  const setWidth = (id: SectionId, width: SectionWidth) => {
    widthMenu = null
    changeSections({ ...prefs, widths: { ...prefs.widths, [id]: width } })
  }
  let widthMenu = $state<SectionId | null>(null)
  let dragging = $state<SectionId | null>(null)
  /** Where the dragged section would land: before this section (null = at the end). */
  let dropBefore = $state<SectionId | null | undefined>(undefined)

  function dropTargetAt(x: number, y: number): SectionId | null | undefined {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-section-id]')
    if (!el) return undefined
    const id = el.dataset.sectionId as SectionId
    const box = el.getBoundingClientRect()
    // Wide sections split top/bottom, narrow ones left/right: past the middle = after it.
    const after = box.width > box.height * 2 ? y > box.top + box.height / 2 : x > box.left + box.width / 2
    if (!after) return id
    const next = shownSections[shownSections.indexOf(id) + 1]
    return next ?? null
  }
  function onHandleDown(event: PointerEvent, id: SectionId) {
    if (event.button !== 0) return
    event.preventDefault()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    dragging = id
    dropBefore = undefined
  }
  function onHandleMove(event: PointerEvent) {
    if (dragging) dropBefore = dropTargetAt(event.clientX, event.clientY)
  }
  function onHandleUp() {
    const id = dragging
    const before = dropBefore
    dragging = null
    dropBefore = undefined
    if (!id || before === undefined || before === id) return
    const order = placeSection(prefs, id, before)
    if (order.join() !== sectionLayout(prefs).map((s) => s.id).join()) changeSections({ ...prefs, order })
  }
  function onHandleKey(event: KeyboardEvent, id: SectionId) {
    const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : 0
    if (step === 0) return
    event.preventDefault()
    changeSections({ ...prefs, order: moveSection(prefs, id, step, shownSections) })
  }
  const widthSpan: Record<SectionWidth, string> = { full: 'md:col-span-4', half: 'md:col-span-2', quarter: 'md:col-span-1' }
  const widthName: Record<SectionWidth, () => string> = {
    full: m.dashboard_width_full,
    half: m.dashboard_width_half,
    quarter: m.dashboard_width_quarter,
  }

  // null while the Assistant plugin is switched off: no way into a panel that is not there.
  const assistant = assistantIfOn()
  const canManagePlugins = $derived(canOpen(capabilities, '/settings/modules'))

  // An approval asked from outside a chat (the ee CLI, MCP, a connected agent) has no chat card to decide
  // it in: owner and admins decide it right here (POST /api/approvals/[id], kernel.approvals_decide).
  let decidingApproval = $state<string | null>(null)
  let approvalError = $state<{ id: string; message: string } | null>(null)
  async function decideApproval(id: string, decision: ApprovalDecision) {
    if (decidingApproval) return
    decidingApproval = id
    approvalError = null
    try {
      await postApprovalDecision(fetch, id, decision)
      await invalidateAll()
    } catch (err) {
      approvalError = { id, message: err instanceof Error ? err.message : String(err) }
    } finally {
      decidingApproval = null
    }
  }

  const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
  const when = (iso: string) => timeFormat.format(new Date(iso))
  const dayTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
  const whenDay = (iso: string | null) => (iso ? dayTime.format(new Date(iso)) : '')

  const overview = $derived(dashboard.overview)
  const inbox = $derived(dashboard.inbox)
  const tasks = $derived(dashboard.tasks)
  // The person's due reminders: one item each, however many occurrences are open.
  const reminders = $derived(dashboard.reminders)
  // AI co-workers' finished proactive work (rhythms, assignments) for this person (C6).
  const coworkerNotices = $derived(dashboard.coworkerNotices)
  // Decision questions asked of this person: Jev was unsure, the person answers from the closed set (CB2, decisions.answer).
  const decisionQuestions = $derived(dashboard.decisionQuestions)
  // The company's own modules: a failed one, a deploy waiting for an admin, the owner's sharing OK (U2).
  const moduleNotices = $derived(dashboard.moduleNotices)
  const taskCount = $derived(
    tasks.assignedToMe.length +
      tasks.updates.length +
      reminders.length +
      coworkerNotices.length +
      decisionQuestions.length +
      moduleNotices.length,
  )
  const warnings = $derived((dashboard.backup ? 1 : 0) + (dashboard.update ? 1 : 0))
  // Open questions colleagues asked me count as waiting on me (wish f3fc516e).
  const needsYou = $derived(overview.approvals.length + taskCount + warnings + dashboard.questionsForMe.length)
  // Assigned tasks live in Projects › Todos, reminders in Memory › Reminders; the dashboard's buttons post to those pages' actions.
  const tasksPage = resolve('/m/memory/projects')
  const remindersPage = resolve('/m/memory/reminders')
  /** The dashboard's snooze: later today (Memory › Reminders offers other lengths). */
  const DASHBOARD_SNOOZE_MINUTES = 180
  // Needs-you check-off (wish 10323d4d): dashboard.inbox_done hides the item for this person only; Undo takes it back.
  let lastDone = $state<{ kind: DoneKind; id: string } | null>(null)
  let doneError = $state<string | null>(null)
  const doneSubmit = (kind: DoneKind, id: string) => () =>
    async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
      if (result.type === 'success') {
        lastDone = { kind, id }
        doneError = null
      } else if (result.type === 'failure') {
        doneError = m.dashboard_done_error()
      }
      await update()
    }
  const undoSubmit = () =>
    async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
      if (result.type === 'success') lastDone = null
      else if (result.type === 'failure') doneError = m.dashboard_done_error()
      await update()
    }

  // The daily recap's "Write today's recap now" (recap.run_now): what came of it, when nothing new shows.
  let recapRun = $state<string | null>(null)
  const recapSubmit = () =>
    async ({ result, update }: { result: { type: string; data?: Record<string, unknown> }; update: () => Promise<void> }) => {
      const status = result.type === 'success' ? (result.data?.status as string | undefined) : undefined
      recapRun =
        result.type === 'failure'
          ? m.dashboard_recap_run_error()
          : status === 'empty'
            ? m.dashboard_recap_run_empty()
            : status === 'already'
              ? m.dashboard_recap_run_already()
              : status === 'no_time_zone'
                ? m.dashboard_recap_no_zone()
                : null
      await update()
    }
  const dateTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

  const title = $derived(greetingName ? m.dashboard_title_named({ name: greetingName }) : m.dashboard_title())

  /** A section whose read failed (dashboard.inbox `failed`): its card shows the error, the rest still loads. */
  const failureOf = (id: SectionId) => inbox.failed.find((f) => f.section === id)
  const moduleOn = (id: string) => overview.modules.some((mod) => mod.id === id && mod.active)
  /** Whether a section has a place on this dashboard at all: its module is on (Today: and something is on today). */
  const available = (id: SectionId): boolean => {
    switch (id) {
      case 'needs_you':
        return true
      case 'brain':
        return moduleOn('memory')
      case 'today':
        return failureOf(id) !== undefined || (inbox.today !== null && inbox.today.events.length > 0)
      case 'recap':
        return failureOf(id) !== undefined || inbox.recap !== null
      default:
        return failureOf(id) !== undefined || inbox[id] !== null
    }
  }
  const sectionName: Record<SectionId, () => string> = {
    needs_you: m.dashboard_section_needs_you,
    messages: m.dashboard_section_messages,
    coworkers: m.dashboard_section_coworkers,
    calls: m.dashboard_section_calls,
    today: m.dashboard_section_today,
    email: m.dashboard_section_email,
    drive: m.dashboard_section_drive,
    brain: m.dashboard_section_brain,
    recap: m.dashboard_section_recap,
    security: m.dashboard_section_security,
  }
  /** Each section's page: where "Open" leads. */
  const sectionPage: Partial<Record<SectionId, Pathname>> = {
    messages: '/messages',
    coworkers: '/settings/org',
    calls: '/calls',
    today: '/m/calendar',
    email: '/m/email/inbox',
    drive: '/drive',
    security: '/settings/security',
  }
  const layout = $derived(sectionLayout(prefs))
  // The customize list offers every section whose module is on (Today even on a free day).
  const customizable = $derived(layout.filter((s) => s.id === 'today' ? inbox.today !== null : available(s.id) || s.id === 'needs_you'))
  // Wish 2552fdd6: a notification that lands here names its section (`/?section=recap`, see
  // dashboardSectionHref). The dashboard scrolls it into view and briefly rings it — on first load
  // (a push opening the app), on an in-app bell click, and when the dashboard is already open
  // (afterNavigate runs on every navigation, the same-page one included). A section the person
  // hid is shown for this visit only (their saved choice stays); one whose module is off has
  // nothing to show, so the page stays at the top.
  let focused = $state<SectionId | null>(null)
  let ringed = $state<SectionId | null>(null)
  let ringTimer: ReturnType<typeof setTimeout> | undefined
  async function focusSection(id: SectionId) {
    focused = id
    await tick()
    const el = document.querySelector<HTMLElement>(`[data-section-id="${id}"]`)
    if (!el) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
    clearTimeout(ringTimer)
    ringed = id
    ringTimer = setTimeout(() => (ringed = null), 1800)
  }
  afterNavigate(({ to }) => {
    const id = to?.url.searchParams.get(SECTION_FOCUS_PARAM)
    if (isSection(id)) void focusSection(id)
  })

  const shownSections = $derived(layout.filter((s) => (!s.hidden || s.id === focused) && available(s.id)).map((s) => s.id))

  /** The display shows at most two digits, like the website's. */
  const count = (n: number) => (n > 99 ? '99+' : String(n))

  /** A section's stage on the theme tokens: white with dark text in light, dark grey with light text in dark. */
  const cardStage = 'bg-card text-card-foreground [--on-soft:var(--muted-foreground)] [--on-wash:var(--muted)]'
  const inkPill =
    'inline-flex h-8 shrink-0 items-center rounded-full bg-primary px-3.5 text-sm font-medium text-primary-foreground outline-none hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
  const row =
    'flex h-11 min-w-0 items-center justify-between gap-3 rounded-full bg-background pr-1.5 pl-1.5 text-sm'
  const taskRow =
    'flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-[1.375rem] bg-background py-1.5 pr-1.5 pl-1.5 text-sm'
  const linkRow =
    'flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-[1.375rem] bg-background py-1.5 pr-3 pl-1.5 text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring'
  const softPill =
    'inline-flex h-8 shrink-0 items-center rounded-full bg-muted px-3.5 text-sm font-medium outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
  const iconButton =
    'grid size-8 shrink-0 place-items-center rounded-full bg-muted outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40'
</script>

<!-- One section's frame: the same card stage, heading, count and Open link everywhere. -->
{#snippet frame(id: SectionId, badge: number | null, body: import('svelte').Snippet)}
  {@const Icon = iconFor(id === 'security' ? id : (SECTION_MODULE[id] ?? 'dashboard'))}
  {@const width = sectionWidth(prefs, id)}
  {@const name = sectionName[id]()}
  <section
    class="stage {cardStage} h-full min-w-0 items-stretch justify-start gap-3 p-5 {widthSpan[width]} {dragging === id ? 'opacity-50' : ''} {dragging && dropBefore === id ? 'ring-2 ring-ring' : ''} scroll-mt-4 transition-shadow duration-500 {ringed === id ? 'ring-2 ring-ring' : ''}"
    data-focused={ringed === id ? 'true' : undefined}
    data-testid="dashboard-section-{id}"
    data-section-id={id}
    data-width={width}
    aria-label={name}
  >
    <div class="hairline flex items-start justify-between gap-3">
      <div class="relative -my-1 -ml-2 flex shrink-0 items-center">
        <button
          type="button"
          class="grid size-7 cursor-grab touch-none place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
          aria-label={m.dashboard_section_drag({ name })}
          title={m.dashboard_section_drag({ name })}
          data-testid="dashboard-drag-{id}"
          onpointerdown={(e) => onHandleDown(e, id)}
          onpointermove={onHandleMove}
          onpointerup={onHandleUp}
          onpointercancel={() => ((dragging = null), (dropBefore = undefined))}
          onkeydown={(e) => onHandleKey(e, id)}
        >
          <GripVertical class="size-4" aria-hidden="true" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          class="grid size-7 place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={m.dashboard_section_width({ name })}
          title={m.dashboard_section_width({ name })}
          aria-haspopup="menu"
          aria-expanded={widthMenu === id}
          data-testid="dashboard-width-{id}"
          onclick={() => (widthMenu = widthMenu === id ? null : id)}
        >
          <Settings2 class="size-3.5" aria-hidden="true" strokeWidth={1.75} />
        </button>
        {#if widthMenu === id}
          <div
            role="menu"
            tabindex="-1"
            aria-label={m.dashboard_section_width({ name })}
            class="absolute top-full left-0 z-20 mt-1 flex w-44 flex-col gap-0.5 rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
            data-testid="dashboard-width-menu-{id}"
            onkeydown={(e) => e.key === 'Escape' && (widthMenu = null)}
          >
            {#each SECTION_WIDTHS as w (w)}
              <button
                type="button"
                role="menuitemradio"
                aria-checked={width === w}
                class="flex h-8 items-center justify-between gap-2 rounded-xl px-2.5 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted"
                data-testid="dashboard-width-{id}-{w}"
                onclick={() => setWidth(id, w)}
              >
                {widthName[w]()}
                {#if width === w}<Check class="size-4" aria-hidden="true" strokeWidth={1.75} />{/if}
              </button>
            {/each}
          </div>
        {/if}
      </div>
      <h2 class="mr-auto flex min-w-0 items-center gap-2 text-[15px] leading-snug font-medium">
        <Icon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" strokeWidth={1.75} />
        <span class="truncate">{name}</span>
        {#if badge !== null}
          <span
            class="chip h-6 px-2.5 font-mono text-[13px] {badge > 0 ? 'bg-(--tone-coral) text-white' : 'bg-muted'}"
            data-testid="dashboard-section-{id}-count">{count(badge)}</span
          >
        {/if}
      </h2>
      {#if sectionPage[id]}
        <a href={appHref(sectionPage[id])} class="{softPill} h-7 px-3 text-[13px]">{m.dashboard_open()}</a>
      {/if}
    </div>
    {@render body()}
  </section>
{/snippet}

{#snippet empty(text: string, testid: string)}
  <p class="{row} pr-4 text-muted-foreground" data-testid={testid}>
    <span class="flex min-w-0 items-center gap-3">
      <span class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary" aria-hidden="true"
        ><span class="size-2 rounded-full bg-background dark:bg-muted-foreground"></span></span
      >
      {text}
    </span>
  </p>
{/snippet}

{#snippet linked(href: string, title: string, meta: string, testid: string, dot: string = 'bg-coral')}
  <li>
    <a href={appHref(href as Pathname)} class={linkRow} data-testid={testid}>
      <span class="flex min-w-0 items-center gap-3">
        <span class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary" aria-hidden="true"
          ><span class="size-2 rounded-full {dot}"></span></span
        >
        <span class="flex min-w-0 flex-col">
          <span class="truncate">{title}</span>
          {#if meta}<span class="truncate text-muted-foreground">{meta}</span>{/if}
        </span>
      </span>
    </a>
  </li>
{/snippet}

<!-- Needs-you check-off (wish 10323d4d): "I have handled / taken note of it" — off my dashboard, decides nothing. -->
{#snippet doneButton(kind: DoneKind, id: string)}
  <form method="POST" action="{resolve('/')}?/inboxDone" use:enhance={doneSubmit(kind, id)}>
    <input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="id" value={id} />
    <button type="submit" class="{softPill} gap-1.5" title={m.dashboard_done_title()} data-testid="dashboard-item-done" data-kind={kind}>
      <Check class="size-4" aria-hidden="true" strokeWidth={1.75} />{m.dashboard_done()}
    </button>
  </form>
{/snippet}

<PageFrame testid="dashboard">
  <div class="flex min-w-0 items-start justify-between gap-3">
    <PageHeader
      {title}
      description={companyName ? m.dashboard_description_company({ company: companyName }) : m.dashboard_description()}
    />
    <div class="mt-1 flex shrink-0 items-center gap-2">
    <!-- Light / dark right from the dashboard: the same switch as Settings (members.set_my_appearance). -->
    <ThemeSwitch testid="dashboard-theme-switch" />
    <button
      type="button"
      class="{softPill} gap-2"
      aria-pressed={customizing}
      onclick={() => (customizing = !customizing)}
      data-testid="dashboard-customize"
    >
      <SlidersHorizontal class="size-4" aria-hidden="true" strokeWidth={1.75} />
      {customizing ? m.dashboard_customize_done() : m.dashboard_customize()}
    </button>
    </div>
  </div>

  {#if customizing}
    <!-- The person's own choice: show/hide and order (dashboard.set_sections). -->
    <section class="mt-4 rounded-[1.75rem] bg-card p-4" data-testid="dashboard-customize-panel" aria-label={m.dashboard_customize_title()}>
      <h2 class="text-[15px] font-medium">{m.dashboard_customize_title()}</h2>
      <p class="text-sm text-muted-foreground">{m.dashboard_customize_hint()}</p>
      <ul class="mt-3 flex flex-col gap-1.5">
        {#each customizable as s, i (s.id)}
          {@const name = sectionName[s.id]()}
          <li class={taskRow} data-testid="dashboard-customize-{s.id}" data-hidden={s.hidden}>
            <span class="min-w-0 truncate pl-2.5 {s.hidden ? 'text-muted-foreground line-through' : ''}">{name}</span>
            <span class="flex shrink-0 items-center gap-1.5">
              <button type="button" class={iconButton} aria-label={m.dashboard_section_up({ name })} disabled={i === 0} onclick={() => move(s.id, -1)}>
                <ArrowUp class="size-4" aria-hidden="true" strokeWidth={1.75} />
              </button>
              <button type="button" class={iconButton} aria-label={m.dashboard_section_down({ name })} disabled={i === customizable.length - 1} onclick={() => move(s.id, 1)}>
                <ArrowDown class="size-4" aria-hidden="true" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                class={iconButton}
                aria-label={s.hidden ? m.dashboard_section_show({ name }) : m.dashboard_section_hide({ name })}
                onclick={() => toggleSection(s.id)}
                data-testid="dashboard-toggle-{s.id}"
              >
                {#if s.hidden}<EyeOff class="size-4" aria-hidden="true" strokeWidth={1.75} />{:else}<Eye class="size-4" aria-hidden="true" strokeWidth={1.75} />{/if}
              </button>
            </span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
  {#if sectionsError}
    <ErrorNotice class="mt-2" testid="dashboard-sections-error" error={sectionsError} attempted="Saving your dashboard sections" />
  {/if}

  {#if providerMissing}
    <!-- Kept from the former full-screen gate: without a provider the assistant cannot work. -->
    <div
      class="mt-4 flex min-w-0 flex-col gap-3 rounded-[1.75rem] bg-foreground p-2 text-background dark:bg-secondary dark:text-secondary-foreground sm:flex-row sm:items-center sm:rounded-full"
      data-testid="dashboard-provider-notice"
    >
      <span class="flex min-w-0 items-center gap-3">
        <span class="ring-face size-9 shrink-0" aria-hidden="true"></span>
        <span class="min-w-0 text-sm">
          <span class="font-medium">{m.dashboard_provider_title()}</span>
          <span class="text-background/65 dark:text-muted-foreground">{m.dashboard_provider_body()}</span>
        </span>
      </span>
      <a
        href={resolve('/settings/llm')}
        class="inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-background px-4 text-sm font-medium text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-background dark:focus-visible:ring-ring sm:ml-auto"
        data-testid="dashboard-provider-connect">{m.dashboard_provider_connect()}</a
      >
    </div>
  {/if}

  {#if mailMissing}
    <!-- Sign-in codes go out by email: without a sender nobody gets back in by code (passkeys still work). -->
    <div
      class="mt-4 flex min-w-0 flex-col gap-3 rounded-[1.75rem] bg-foreground p-2 text-background dark:bg-secondary dark:text-secondary-foreground sm:flex-row sm:items-center sm:rounded-full"
      data-testid="dashboard-mail-notice"
    >
      <span class="flex min-w-0 items-center gap-3">
        <span class="ring-face size-9 shrink-0" aria-hidden="true"></span>
        <span class="min-w-0 text-sm">
          <span class="font-medium">{m.dashboard_mail_title()}</span>
          <span class="text-background/65 dark:text-muted-foreground"
            >{m.dashboard_mail_body()}</span
          >
        </span>
      </span>
      <a
        href={resolve('/m/email/setup')}
        class="inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-background px-4 text-sm font-medium text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-background dark:focus-visible:ring-ring sm:ml-auto"
        data-testid="dashboard-mail-setup">{m.dashboard_mail_setup()}</a
      >
    </div>
  {/if}

  <div class="mt-4 grid min-w-0 grid-cols-1 gap-2 @3xl:grid-cols-4" data-testid="dashboard-sections">
    {#each shownSections as id (id)}
      {#if id === 'needs_you'}
        {@render frame('needs_you', needsYou, needsYouBody)}
      {:else if failureOf(id)}
        {@const failure = failureOf(id)!}
        {#snippet failedBody()}
          <ErrorNotice testid="dashboard-section-error-{id}" error={failure.error} agent={failure.agent} />
        {/snippet}
        {@render frame(id, null, failedBody)}
      {:else if id === 'messages' && inbox.messages}
        {@const messages = inbox.messages}
        {#snippet messagesBody()}
          {#if messages.conversations.length === 0}
            {@render empty(m.dashboard_messages_empty(), 'dashboard-messages-empty')}
          {:else}
            <ul class="flex flex-col gap-1.5">
              {#each messages.conversations as c (c.conversationId)}
                {@render linked(c.href, `${c.title} · ${m.dashboard_messages_unread({ count: c.unread })}`, [c.author, c.text].filter(Boolean).join(': '), 'dashboard-message')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('messages', messages.unread, messagesBody)}
      {:else if id === 'coworkers' && inbox.coworkers}
        {@const work = inbox.coworkers.work}
        {#snippet coworkersBody()}
          {#if work.length === 0}
            {@render empty(m.dashboard_coworkers_empty(), 'dashboard-coworkers-empty')}
          {:else}
            <ul class="flex flex-col gap-1.5">
              {#each work as w (w.runId)}
                {@render linked(w.href, `${w.coworkerName} · ${triggerLabel(w.trigger as never)}`, whenDay(w.at), 'dashboard-coworker-work', 'bg-background')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('coworkers', null, coworkersBody)}
      {:else if id === 'calls' && inbox.calls}
        {@const calls = inbox.calls}
        {#snippet callsBody()}
          {#if calls.upcoming.length === 0 && calls.recaps.length === 0}
            {@render empty(m.dashboard_calls_empty(), 'dashboard-calls-empty')}
          {:else}
            <ul class="flex flex-col gap-1.5">
              {#each calls.upcoming as c (c.callId)}
                {@render linked(c.href, c.title, c.state === 'scheduled' ? whenDay(c.at) : m.dashboard_calls_live(), 'dashboard-call', c.state === 'scheduled' ? 'bg-background' : 'bg-coral')}
              {/each}
              {#each calls.recaps as r (r.callId)}
                {@render linked(r.href, `${m.dashboard_calls_recap()}: ${r.title}`, r.recap, 'dashboard-call-recap', 'bg-background')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('calls', null, callsBody)}
      {:else if id === 'today' && inbox.today}
        {@const today = inbox.today}
        {#snippet todayBody()}
          <ol class="flex flex-col gap-1.5">
            {#each today.events as e (e.key)}
              {@render linked(e.href, e.title, e.allDay ? m.dashboard_today_all_day() : `${when(e.at ?? e.end)} – ${when(e.end)}`, 'dashboard-today-event', 'bg-background')}
            {/each}
          </ol>
        {/snippet}
        {@render frame('today', today.events.length, todayBody)}
      {:else if id === 'email' && inbox.email}
        {@const email = inbox.email}
        {#snippet emailBody()}
          {#if email.unread === 0}
            {@render empty(m.dashboard_email_empty(), 'dashboard-email-empty')}
          {:else}
            <p class="text-sm text-muted-foreground" data-testid="dashboard-email-unread">{m.dashboard_email_unread({ count: email.unread })}</p>
            <ul class="flex flex-col gap-1.5">
              {#each email.newest as mail (mail.messageId)}
                {@render linked(mail.href, mail.subject, `${mail.from} · ${whenDay(mail.at)}`, 'dashboard-mail')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('email', email.unread, emailBody)}
      {:else if id === 'drive' && inbox.drive}
        {@const drive = inbox.drive}
        {#snippet driveBody()}
          {#if drive.added === 0}
            {@render empty(m.dashboard_drive_empty(), 'dashboard-drive-empty')}
          {:else}
            <p class="text-sm text-muted-foreground" data-testid="dashboard-drive-added">{m.dashboard_drive_added({ count: drive.added })}</p>
            <ul class="flex flex-col gap-1.5">
              {#each drive.newest as file (file.fileId)}
                {@render linked(file.href, file.name, whenDay(file.at), 'dashboard-drive-file', 'bg-background')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('drive', null, driveBody)}
      {:else if id === 'recap' && inbox.recap}
        {@const recap = inbox.recap}
        {#snippet recapBody()}
          {#if recap.latest}
            <div class="flex flex-col gap-1.5 rounded-[1.375rem] bg-background p-4" data-testid="dashboard-recap-latest">
              <p class="text-sm whitespace-pre-line" data-testid="dashboard-recap-text">{recap.latest.text}</p>
              <p class="text-xs text-muted-foreground">{m.dashboard_recap_of({ when: dateTime.format(new Date(recap.latest.at)) })}</p>
            </div>
          {:else}
            {@render empty(
              !recap.enabled
                ? m.dashboard_recap_off()
                : recap.nextAt
                  ? m.dashboard_recap_empty_next({ when: dateTime.format(new Date(recap.nextAt)) })
                  : m.dashboard_recap_no_zone(),
              'dashboard-recap-empty',
            )}
          {/if}
          {#if recap.latest && recap.nextAt}
            <p class="text-xs text-muted-foreground" data-testid="dashboard-recap-next">{m.dashboard_recap_next({ when: dateTime.format(new Date(recap.nextAt)) })}</p>
          {/if}
          {#if recapRun}
            <p class="text-sm text-muted-foreground" role="status" data-testid="dashboard-recap-run-result">{recapRun}</p>
          {/if}
          <div class="flex flex-wrap items-center gap-1.5">
            {#if recap.enabled}
              <form method="POST" action="{resolve('/')}?/recapRunNow" use:enhance={recapSubmit}>
                <button type="submit" class={softPill} data-testid="dashboard-recap-run-now">{m.dashboard_recap_run_now()}</button>
              </form>
            {/if}
            <a href="{resolve('/settings')}#recap" class={softPill} data-testid="dashboard-recap-settings">{m.dashboard_recap_settings()}</a>
          </div>
          {#if recap.enabled}
            <p class="text-xs text-muted-foreground" data-testid="dashboard-recap-run-now-hint">{m.dashboard_recap_run_now_hint()}</p>
          {/if}
        {/snippet}
        {@render frame('recap', null, recapBody)}
      {:else if id === 'security' && inbox.security}
        {@const security = inbox.security}
        {#snippet securityBody()}
          <!-- Numbers, no score: what could not be checked is said, never counted as fine. -->
          <ul class="flex flex-col gap-1.5">
            {@render linked(
              security.href,
              security.checkedAt === null
                ? m.security_never_checked()
                : security.critical + security.attention > 0
                  ? m.dashboard_security_open({ critical: security.critical, attention: security.attention })
                  : m.dashboard_security_none(),
              [
                security.unknown > 0 ? m.dashboard_security_unknown({ count: security.unknown }) : null,
                security.checkedAt ? m.security_last_checked({ when: dateTime.format(new Date(security.checkedAt)) }) : null,
              ]
                .filter(Boolean)
                .join(' · '),
              'dashboard-security',
              security.critical > 0 ? 'bg-destructive' : security.attention > 0 ? 'bg-coral' : 'bg-background',
            )}
          </ul>
        {/snippet}
        {@render frame('security', security.checkedAt === null ? null : security.critical + security.attention, securityBody)}
      {:else if id === 'brain'}
        {#snippet brainBody()}
          <!-- Lightning question + patterns, ported from eigenMesh (fetched on mount). -->
          <BrainSlot live={brainLive} />
          <!-- What's happening (wish 75a4e570): the brain's digest of observable activity. -->
          <PatternsCard patterns={dashboard.patterns} />
        {/snippet}
        {@render frame('brain', null, brainBody)}
      {/if}
    {/each}
  </div>
</PageFrame>

{#snippet needsYouBody()}
  <div id="needs-you" class="flex scroll-mt-6 flex-col gap-3" data-testid="overview-approvals">
    <p class="on-soft text-sm">{m.dashboard_needs_you_hint()}</p>
    <span class="sr-only">{m.dashboard_needs_you_count({ count: needsYou })}</span>
    {#if lastDone}
      <div class="{row} pr-1.5 pl-4 text-muted-foreground" data-testid="dashboard-done-notice" role="status">
        <span class="min-w-0 truncate">{m.dashboard_done_notice()}</span>
        <form method="POST" action="{resolve('/')}?/inboxUndone" use:enhance={undoSubmit}>
          <input type="hidden" name="kind" value={lastDone.kind} />
          <input type="hidden" name="id" value={lastDone.id} />
          <button type="submit" class={softPill} data-testid="dashboard-done-undo">{m.dashboard_done_undo()}</button>
        </form>
      </div>
    {/if}
    {#if doneError}
      <ErrorNotice class="text-sm" error={doneError} attempted="Ticking off an item in Needs you" />
    {/if}
    {#if dashboard.backup}
      <div class={row} data-testid="overview-backup-notice" data-kind={dashboard.backup.kind}>
        <span class="flex min-w-0 items-center gap-3">
          <span
            class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary"
            aria-hidden="true"><span class="size-2 rounded-full bg-destructive"></span></span
          >
          <span class="min-w-0 truncate">{dashboard.backup.text}</span>
        </span>
        <a href={resolve('/settings/backups')} class={inkPill}>{m.dashboard_open_backups()}</a>
      </div>
    {/if}
    {#if dashboard.update}
      <div class={row} data-testid="overview-update-notice" data-kind={dashboard.update.kind}>
        <span class="flex min-w-0 items-center gap-3">
          <span
            class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary"
            aria-hidden="true"><span class="size-2 rounded-full bg-destructive"></span></span
          >
          <span class="min-w-0 truncate">{dashboard.update.text}</span>
        </span>
        <a href={resolve('/settings/updates')} class={inkPill}>{m.dashboard_open_updates()}</a>
      </div>
    {/if}
    {#if taskCount > 0}
      <!-- Tasks other members gave this person, what happened on the ones they gave out, and their own due reminders. -->
      <ul class="flex flex-col gap-1.5" data-testid="dashboard-tasks">
        {#each tasks.assignedToMe as task (task.id)}
          <li class={taskRow} data-testid="dashboard-task-assigned">
            <span class="flex min-w-0 items-center gap-3">
              <span
                class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary"
                aria-hidden="true"><span class="size-2 rounded-full bg-coral"></span></span
              >
              <span class="flex min-w-0 flex-col">
                <span class="truncate">{task.title}</span>
                <span class="truncate text-muted-foreground"
                  >{metaLine(task)}{task.context ? ` · ${task.context}` : ''}</span
                >
              </span>
            </span>
            <span class="flex shrink-0 items-center gap-1.5">
              <a href="{tasksPage}#assigned-{task.id}" class={softPill}>{m.dashboard_open()}</a>
              <form method="POST" action="{tasksPage}?/complete" use:enhance>
                <input type="hidden" name="task_id" value={task.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-task-done"
                  >{m.dashboard_task_done()}</button
                >
              </form>
            </span>
          </li>
        {/each}
        {#each tasks.updates as task (task.id)}
          <li class={taskRow} data-testid="dashboard-task-update">
            <span class="flex min-w-0 items-center gap-3">
              <span
                class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary"
                aria-hidden="true"><span class="size-2 rounded-full bg-background dark:bg-muted-foreground"></span></span
              >
              <span class="flex min-w-0 flex-col">
                <span class="truncate">{updateLine(task)}</span>
                <span class="truncate text-muted-foreground">{metaLine(task)}</span>
              </span>
            </span>
            <span class="flex shrink-0 items-center gap-1.5">
              <a href="{tasksPage}#assigned-{task.id}" class={softPill}>{m.dashboard_open()}</a>
              <form method="POST" action="{tasksPage}?/seen" use:enhance>
                <input type="hidden" name="task_id" value={task.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-task-seen"
                  >{m.dashboard_task_seen()}</button
                >
              </form>
            </span>
          </li>
        {/each}
        {#each reminders as reminder (reminder.id)}
          <li class={taskRow} data-testid="dashboard-reminder">
            <span class="flex min-w-0 items-center gap-3">
              <span
                class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary"
                aria-hidden="true"><span class="size-2 rounded-full bg-coral"></span></span
              >
              <span class="flex min-w-0 flex-col">
                <span class="truncate">{reminder.title}</span>
                <span class="truncate text-muted-foreground"
                  >{dueLine(reminder)}{reminder.note ? ` · ${reminder.note}` : ''}</span
                >
              </span>
            </span>
            <span class="flex shrink-0 items-center gap-1.5">
              <a href="{remindersPage}#reminder-{reminder.id}" class={softPill}>{m.dashboard_open()}</a>
              <form method="POST" action="{remindersPage}?/snooze" use:enhance>
                <input type="hidden" name="reminder_id" value={reminder.id} />
                <input type="hidden" name="minutes" value={DASHBOARD_SNOOZE_MINUTES} />
                <button
                  type="submit"
                  class={softPill}
                  title={m.dashboard_reminder_snooze_title()}
                  data-testid="dashboard-reminder-snooze">{m.dashboard_reminder_later()}</button
                >
              </form>
              {#if reminder.due && reminder.due.count > 1}
                <form method="POST" action="{remindersPage}?/complete" use:enhance>
                  <input type="hidden" name="reminder_id" value={reminder.id} />
                  <input type="hidden" name="all" value="1" />
                  <button
                    type="submit"
                    class={softPill}
                    data-testid="dashboard-reminder-done-all"
                    >{m.dashboard_reminder_done_all({ count: reminder.due.count })}</button
                  >
                </form>
              {/if}
              <form method="POST" action="{remindersPage}?/complete" use:enhance>
                <input type="hidden" name="reminder_id" value={reminder.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-reminder-done"
                  >{m.dashboard_task_done()}</button
                >
              </form>
            </span>
          </li>
        {/each}
        {#each coworkerNotices as notice (notice.run.id)}
          <li class={taskRow} data-testid="dashboard-coworker-notice" data-status={notice.run.status}>
            <span class="flex min-w-0 items-center gap-3">
              <span class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary" aria-hidden="true"
                ><span class="size-2 rounded-full {notice.run.status === 'done' ? 'bg-background' : 'bg-coral'}"></span></span
              >
              <span class="flex min-w-0 flex-col">
                <span class="truncate"
                  >{m.coworkers_notice_line({
                    name: notice.coworker.name,
                    trigger: triggerLabel(notice.run.triggerKind),
                    status: statusLabel(notice.run),
                  })}</span
                >
                <span class="truncate text-muted-foreground">{when(notice.at)}</span>
              </span>
            </span>
            <span class="flex shrink-0 items-center gap-1.5">
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a server-built link (the post, the task or the profile) -->
              <a href={notice.href} class={softPill} data-testid="dashboard-coworker-notice-open">{m.coworkers_notice_open()}</a>
              <form method="POST" action="{resolve('/(nucleus)/settings/org/[id]', { id: notice.coworker.id })}?/noticeSeen" use:enhance>
                <input type="hidden" name="run_id" value={notice.run.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-coworker-notice-seen">{m.coworkers_notice_seen()}</button>
              </form>
            </span>
          </li>
        {/each}
        {#each decisionQuestions as question (question.id)}
          <li class={taskRow} data-testid="dashboard-decision-question" data-kind={question.kind}>
            <span class="flex min-w-0 items-center gap-3">
              <span class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary" aria-hidden="true"
                ><span class="size-2 rounded-full bg-coral"></span></span
              >
              <span class="flex min-w-0 flex-col">
                <span class="truncate">{question.question}</span>
                <span class="truncate text-muted-foreground">{question.title} · {when(question.askedAt)}</span>
              </span>
            </span>
            <!-- One answer from the closed set: decisions.answer, logged as the human label. -->
            <span class="flex shrink-0 items-center gap-1.5">
            <form method="POST" action="{resolve('/')}?/decisionAnswer" use:enhance class="flex shrink-0 items-center gap-1.5">
              <input type="hidden" name="decision_id" value={question.id} />
              {#each question.choices as option, i (option.choice)}
                <button
                  type="submit"
                  name="choice"
                  value={option.choice}
                  class={i === 0 ? inkPill : softPill}
                  data-testid="dashboard-decision-answer">{option.label}</button
                >
              {/each}
            </form>
            {@render doneButton('decision', question.id)}
            </span>
          </li>
        {/each}
        {#each moduleNotices as notice (notice.kind === 'module_sharing' ? 'sharing' : `${notice.kind}:${notice.moduleId}`)}
          <li class={taskRow} data-testid="dashboard-module-notice" data-kind={notice.kind}>
            <span class="flex min-w-0 items-center gap-3">
              <span class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary" aria-hidden="true"
                ><span class="size-2 rounded-full bg-coral"></span></span
              >
              <span class="flex min-w-0 flex-col">
                <span class="truncate"
                  >{notice.kind === 'module_deploy_needs_admin'
                    ? m.dashboard_module_deploy_waiting({ name: notice.name, commit: notice.commit.slice(0, 12) })
                    : notice.sentence}</span
                >
              </span>
            </span>
            {#if notice.kind === 'module_sharing'}
              <form method="POST" action="{resolve('/settings/modules/company')}?/acceptSharing" use:enhance>
                <button type="submit" class={inkPill} data-testid="dashboard-module-sharing-ok">{m.dashboard_module_sharing_ok()}</button>
              </form>
            {:else}
              <span class="flex shrink-0 items-center gap-1.5">
                <a href={resolve('/settings/modules/company')} class={softPill} data-testid="dashboard-module-open">{m.dashboard_open()}</a>
                {@render doneButton('module', moduleNoticeId(notice))}
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if overview.approvals.length === 0 && warnings === 0 && taskCount === 0 && dashboard.questionsForMe.length === 0}
      <p class="{row} pr-4 text-muted-foreground">
        <span class="flex min-w-0 items-center gap-3">
          <span
            class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary"
            aria-hidden="true"><span class="size-2 rounded-full bg-background dark:bg-muted-foreground"></span></span
          >
          {m.dashboard_nothing_waiting()}
        </span>
      </p>
    {:else if overview.approvals.length > 0}
      <ul class="flex flex-col gap-1.5">
        {#each overview.approvals as approval (approval.id)}
          <li class={row}>
            <span class="flex min-w-0 items-center gap-3">
              <span
                class="grid size-8 shrink-0 place-items-center rounded-full bg-foreground dark:bg-secondary"
                aria-hidden="true"><span class="size-2 rounded-full bg-coral"></span></span
              >
              <span class="min-w-0 truncate">{approval.text}</span>
            </span>
            <!-- Decided here (owner/admin) or in the conversation that raised it; Done only takes it off my list. -->
            <span class="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
              {#if canManagePlugins}
                <button
                  type="button"
                  onclick={() => decideApproval(approval.id, 'approved')}
                  disabled={decidingApproval !== null}
                  class="{inkPill} disabled:opacity-50"
                  data-testid="overview-approval-approve">{m.ui_approval_approve()}</button
                >
                <button
                  type="button"
                  onclick={() => decideApproval(approval.id, 'denied')}
                  disabled={decidingApproval !== null}
                  class="{softPill} disabled:opacity-50"
                  data-testid="overview-approval-deny">{m.ui_approval_deny()}</button
                >
              {/if}
              {#if assistant}
                <button
                  type="button"
                  onclick={() => assistant.openPanel('chat')}
                  class={inkPill}
                  data-testid="overview-approval-review">{m.dashboard_approval_review()}</button
                >
              {/if}
              {@render doneButton('approval', approval.id)}
            </span>
          </li>
          {#if approvalError?.id === approval.id}
            <li>
              <ErrorNotice
                class="text-xs"
                error={approvalError.message}
                attempted={`Deciding the approval for ${approval.text} on the dashboard (Needs you)`}
              />
            </li>
          {/if}
        {/each}
      </ul>
      {#if !assistant}
        <p
          class="text-sm text-muted-foreground"
          data-testid="overview-approvals-assistant-off"
        >
          {m.dashboard_approvals_brain_off()}{#if canManagePlugins}
            {m.dashboard_approvals_switch_on()} <a
              href={resolve('/settings/modules')}
              class="underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >{m.dashboard_settings_plugins()}</a
            >.{/if}
        </p>
      {/if}
    {/if}
    {#if dashboard.questionsForMe.length > 0}
      <!-- Questions colleagues asked me, answerable here (wish f3fc516e). -->
      <DashboardQuestionsCard questions={dashboard.questionsForMe}>
        {#snippet done(id)}{@render doneButton('question', id)}{/snippet}
      </DashboardQuestionsCard>
    {/if}
  </div>
{/snippet}
