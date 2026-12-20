<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- inbox hrefs are server-built app paths, opened through appHref() */
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right'
  import Check from '@lucide/svelte/icons/check'
  import Eye from '@lucide/svelte/icons/eye'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import GripVertical from '@lucide/svelte/icons/grip-vertical'
  import Settings2 from '@lucide/svelte/icons/settings-2'
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import { enhance } from '$app/forms'
  import { afterNavigate, invalidateAll } from '$app/navigation'
  import { onMount, tick } from 'svelte'
  import { resolve } from '$app/paths'
  import { canOpen, type Capabilities } from '$lib/access/capabilities'
  import { postApprovalDecision, type ApprovalDecision } from '$lib/chat/approvals-client'
  import { assistantIfOn } from '$lib/components/assistant/context'
  import DashboardQuestionsCard from '$lib/components/dashboard-questions-card.svelte'
  import BrainSlot from '$lib/components/dashboard/brain-slot.svelte'
  import CompanyGlance from '$lib/components/dashboard/company-glance.svelte'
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
    greetingLive = false,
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
    /** Asks for the AI-written greeting line (dashboard.greeting) on mount (off in harnesses). */
    greetingLive?: boolean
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
  // The grid is 4 columns from @3xl (the page's own width); a span follows the same query.
  const widthSpan: Record<SectionWidth, string> = { full: '@3xl:col-span-4', half: '@3xl:col-span-2', quarter: '@3xl:col-span-1' }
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
  // Set-up steps that need this person (owner 2026-12-20: listed in Needs you, no banners of their own).
  const setupCount = $derived((providerMissing ? 1 : 0) + (mailMissing ? 1 : 0))
  // Open questions colleagues asked me count as waiting on me (wish f3fc516e).
  const needsYou = $derived(overview.approvals.length + taskCount + warnings + setupCount + dashboard.questionsForMe.length)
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

  /**
   * The header (owner 2026-12-20): with the company's AI connected, it greets by the time of day and
   * the subline is a short line the AI wrote about where the company stands (dashboard.greeting,
   * GET /api/dashboard/greeting, at most one model call per person and part of the day). Without AI —
   * or until the line is in — it stays "Welcome back" and "What you missed". The part of the day is
   * the browser's clock (structure, no model), so it is only known after mount.
   */
  type DayPart = 'morning' | 'afternoon' | 'evening'
  let greeting = $state<{ part: DayPart; line: string } | null>(null)
  let greetingError = $state<string | null>(null)
  const greetingTitle: Record<DayPart, (name: string | null) => string> = {
    morning: (name) => (name ? m.dashboard_greeting_morning({ name }) : m.dashboard_greeting_morning_plain()),
    afternoon: (name) => (name ? m.dashboard_greeting_afternoon({ name }) : m.dashboard_greeting_afternoon_plain()),
    evening: (name) => (name ? m.dashboard_greeting_evening({ name }) : m.dashboard_greeting_evening_plain()),
  }
  onMount(() => {
    if (!greetingLive || providerMissing) return
    const now = new Date()
    const hour = now.getHours()
    const part: DayPart = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    void fetch(`/api/dashboard/greeting?part=${part}&day=${day}`)
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { status?: string; line?: string; error?: string } | null
        if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`)
        // No AI for this person (no provider, AI switched off): the plain header is the answer.
        if (body?.status === 'written' && body.line) greeting = { part, line: body.line }
      })
      .catch((err: unknown) => {
        // The plain header stays; the reason is kept on the header for whoever looks (never canned text).
        greetingError = err instanceof Error ? err.message : String(err)
      })
  })
  const title = $derived(
    greeting
      ? greetingTitle[greeting.part](greetingName)
      : greetingName
        ? m.dashboard_title_named({ name: greetingName })
        : m.dashboard_title(),
  )
  const subline = $derived(
    greeting ? greeting.line : companyName ? m.dashboard_description_company({ company: companyName }) : m.dashboard_description(),
  )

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
  /** Each section's page: where "Open" leads (owner 2026-12-20: every section has one). */
  const sectionPage: Partial<Record<SectionId, Pathname>> = {
    // Tasks given to you live on Projects; reminders and questions link from their own rows.
    needs_you: '/m/memory/projects',
    brain: '/m/memory/projects',
    messages: '/messages',
    coworkers: '/settings/org',
    calls: '/calls',
    today: '/m/calendar',
    email: '/m/email/inbox',
    drive: '/drive',
    security: '/settings/security',
  }
  /** Where a section's Open leads: its page; Recap has none of its own, so its settings. */
  const sectionHref = (id: SectionId): string | null =>
    id === 'recap' ? `${resolve('/settings')}#recap` : sectionPage[id] ? appHref(sectionPage[id]) : null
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

  /**
   * The Tiles look (docs/design-system.md › Tiles, owner 2026-12-20): paper tiles on the stone ground,
   * one cobalt accent, quiet rows without fills. Pills: ink for the one main step, raised for the rest.
   */
  const inkPill =
    'inline-flex h-8 shrink-0 items-center rounded-full bg-(--tiles-ink) px-3.5 text-sm font-medium text-(--tiles-surface) outline-none hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
  const softPill =
    'inline-flex h-8 shrink-0 items-center rounded-full bg-(--tiles-raised) px-3.5 text-sm font-medium text-(--tiles-ink) outline-none hover:bg-(--tiles-track) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
  /** A row in a section's list: a dot, the line and its quiet meta, actions at the end (wrapping, never clipped). */
  const itemRow = 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 text-sm'
  /** A row that is itself a link: the whole line opens the item. */
  const linkRow =
    '-mx-2 flex min-w-0 items-center gap-3 rounded-xl px-2 py-2.5 text-sm outline-none transition-colors hover:bg-(--tiles-raised) focus-visible:ring-2 focus-visible:ring-ring'
  /** The list around rows: hairlines between them, none around. */
  const list = 'flex min-w-0 flex-col divide-y divide-(--tiles-track)'
  /** The dot before a row: cobalt = new or waiting on you, pale = for your information, red = broken. */
  const dotTone = { attention: 'bg-(--tiles-accent)', info: 'bg-(--tiles-tick)', bad: 'bg-destructive' } as const
  type Dot = keyof typeof dotTone
  const headButton =
    'grid size-7 shrink-0 place-items-center rounded-full text-(--tiles-soft) outline-none transition-colors hover:bg-(--tiles-raised) hover:text-(--tiles-ink) focus-visible:ring-2 focus-visible:ring-ring'
  const iconButton =
    'grid size-8 shrink-0 place-items-center rounded-full bg-(--tiles-raised) outline-none hover:bg-(--tiles-track) focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40'

  // Today: the next event that has not started yet gets the cobalt rule and an "in 3 h" pill.
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'narrow' })
  const startsIn = (iso: string, now: number) => {
    const minutes = Math.round((Date.parse(iso) - now) / 60_000)
    return minutes < 60 ? relative.format(minutes, 'minute') : relative.format(Math.round(minutes / 60), 'hour')
  }
  const todayDate = new Date()
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(todayDate)
  const monthName = new Intl.DateTimeFormat(undefined, { month: 'long' }).format(todayDate)
</script>

<!-- One section's tile: the same head (grip · label · Open · width) and an optional reading everywhere. -->
{#snippet frame(id: SectionId, figure: { value: number; sub: string } | null, body: import('svelte').Snippet, index: number)}
  {@const Icon = iconFor(id === 'security' ? id : (SECTION_MODULE[id] ?? 'dashboard'))}
  {@const width = sectionWidth(prefs, id)}
  {@const name = sectionName[id]()}
  {@const open = sectionHref(id)}
  <section
    class="tile tile-enter group/tile @container h-full min-w-0 {widthSpan[width]} {dragging === id ? 'opacity-50' : ''} {dragging && dropBefore === id ? 'ring-2 ring-ring' : ''} scroll-mt-4 {ringed === id ? 'ring-2 ring-ring' : ''}"
    style="--i: {index}"
    data-focused={ringed === id ? 'true' : undefined}
    data-testid="dashboard-section-{id}"
    data-section-id={id}
    data-width={width}
    aria-label={name}
  >
    <div class="flex min-w-0 items-center gap-1">
      <button
        type="button"
        class="{headButton} -ml-1.5 cursor-grab touch-none opacity-0 group-hover/tile:opacity-100 focus-visible:opacity-100 active:cursor-grabbing [@media(hover:none)]:opacity-100"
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
      <h2 class="mr-auto flex min-w-0 items-center gap-2 text-[13px] leading-snug text-(--tiles-soft)">
        <Icon class="size-4 shrink-0 text-(--tiles-accent)" aria-hidden="true" strokeWidth={1.75} />
        <span class="min-w-0 wrap-break-word">{name}</span>
      </h2>
      {#if open}
        <a href={open} class={headButton} aria-label={m.dashboard_open_section({ name })} title={m.dashboard_open_section({ name })} data-testid="dashboard-open-{id}">
          <ArrowUpRight class="size-4" aria-hidden="true" strokeWidth={1.75} />
        </a>
      {/if}
      <div class="relative shrink-0">
        <button
          type="button"
          class={headButton}
          aria-label={m.dashboard_section_width({ name })}
          title={m.dashboard_section_width({ name })}
          aria-haspopup="menu"
          aria-expanded={widthMenu === id}
          data-testid="dashboard-width-{id}"
          onclick={() => (widthMenu = widthMenu === id ? null : id)}
        >
          <Settings2 class="size-4" aria-hidden="true" strokeWidth={1.75} />
        </button>
        {#if widthMenu === id}
          <div
            role="menu"
            tabindex="-1"
            aria-label={m.dashboard_section_width({ name })}
            class="absolute top-full right-0 z-20 mt-1 flex w-44 flex-col gap-0.5 rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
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
    </div>
    {#if figure}
      <div class="min-w-0">
        <p class="tile-figure" data-testid="dashboard-section-{id}-count">{count(figure.value)}</p>
        <p class="tile-sub mt-1.5">{figure.sub}</p>
      </div>
    {/if}
    {@render body()}
  </section>
{/snippet}

<!-- Nothing to show: a quiet line, no fill, no mark (owner 2026-12-20: calm when all is well). -->
{#snippet empty(text: string, testid: string)}
  <p class="tile-sub py-1" data-testid={testid}>{text}</p>
{/snippet}

{#snippet dot(tone: Dot)}
  <span class="size-1.5 shrink-0 rounded-full {dotTone[tone]}" aria-hidden="true"></span>
{/snippet}

<!-- A row's text: the line, and its quiet meta under it. -->
{#snippet lines(title: string, meta: string)}
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="wrap-break-word">{title}</span>
    {#if meta}<span class="wrap-break-word text-(--tiles-soft)">{meta}</span>{/if}
  </span>
{/snippet}

{#snippet linked(href: string, title: string, meta: string, testid: string, tone: Dot = 'attention')}
  <li>
    <a href={appHref(href as Pathname)} class={linkRow} data-testid={testid}>
      {@render dot(tone)}
      {@render lines(title, meta)}
    </a>
  </li>
{/snippet}

<!-- Needs-you check-off (wish 10323d4d): "I have handled / taken note of it" — off my dashboard, decides nothing. -->
{#snippet doneButton(kind: DoneKind, id: string)}
  <form method="POST" action="{resolve('/')}?/inboxDone" use:enhance={doneSubmit(kind, id)} class="flex">
    <input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="id" value={id} />
    <button type="submit" class="{softPill} gap-1.5" title={m.dashboard_done_title()} data-testid="dashboard-item-done" data-kind={kind}>
      <Check class="size-4" aria-hidden="true" strokeWidth={1.75} />{m.dashboard_done()}
    </button>
  </form>
{/snippet}

<div class="flex-1 bg-(--tiles-ground) text-(--tiles-ink)">
<PageFrame testid="dashboard">
  <!-- The title slot (docs/design-system.md › Page frame): the greeting's row is the pane's first 64px row; Customize sits centred in it. -->
  <div class="flex min-w-0 flex-wrap items-start justify-between gap-x-3" data-page-head data-greeting={greeting ? greeting.part : 'plain'} data-greeting-error={greetingError ?? undefined}>
    <PageHeader {title} description={subline} />
    <button
      type="button"
      class="{softPill} mt-4 gap-2"
      aria-pressed={customizing}
      onclick={() => (customizing = !customizing)}
      data-testid="dashboard-customize"
    >
      <SlidersHorizontal class="size-4" aria-hidden="true" strokeWidth={1.75} />
      {customizing ? m.dashboard_customize_done() : m.dashboard_customize()}
    </button>
  </div>

  {#if customizing}
    <!-- The person's own choice: show/hide and order (dashboard.set_sections). -->
    <section class="tile mt-6" data-testid="dashboard-customize-panel" aria-label={m.dashboard_customize_title()}>
      <div>
        <h2 class="text-[15px] font-medium">{m.dashboard_customize_title()}</h2>
        <p class="tile-sub">{m.dashboard_customize_hint()}</p>
      </div>
      <ul class={list}>
        {#each customizable as s, i (s.id)}
          {@const name = sectionName[s.id]()}
          <li class={itemRow} data-testid="dashboard-customize-{s.id}" data-hidden={s.hidden}>
            <span class="min-w-0 wrap-break-word {s.hidden ? 'text-(--tiles-soft) line-through' : ''}">{name}</span>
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

  <div class="mt-6 grid min-w-0 grid-cols-1 gap-4 @3xl:grid-cols-4" data-testid="dashboard-sections">
    {#each shownSections as id, index (id)}
      {#if id === 'needs_you'}
        {@render frame('needs_you', needsYou > 0 ? { value: needsYou, sub: m.dashboard_figure_waiting() } : null, needsYouBody, index)}
      {:else if failureOf(id)}
        {@const failure = failureOf(id)!}
        {#snippet failedBody()}
          <ErrorNotice testid="dashboard-section-error-{id}" error={failure.error} agent={failure.agent} />
        {/snippet}
        {@render frame(id, null, failedBody, index)}
      {:else if id === 'messages' && inbox.messages}
        {@const messages = inbox.messages}
        {#snippet messagesBody()}
          {#if messages.conversations.length === 0}
            {@render empty(m.dashboard_messages_empty(), 'dashboard-messages-empty')}
          {:else}
            <ul class={list}>
              {#each messages.conversations as c (c.conversationId)}
                {@render linked(c.href, `${c.title} · ${m.dashboard_messages_unread({ count: c.unread })}`, [c.author, c.text].filter(Boolean).join(': '), 'dashboard-message')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('messages', messages.unread > 0 ? { value: messages.unread, sub: m.dashboard_figure_unread() } : null, messagesBody, index)}
      {:else if id === 'coworkers' && inbox.coworkers}
        {@const work = inbox.coworkers.work}
        {#snippet coworkersBody()}
          {#if work.length === 0}
            {@render empty(m.dashboard_coworkers_empty(), 'dashboard-coworkers-empty')}
          {:else}
            <ul class={list}>
              {#each work as w (w.runId)}
                {@render linked(w.href, `${w.coworkerName} · ${triggerLabel(w.trigger as never)}`, whenDay(w.at), 'dashboard-coworker-work', 'info')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('coworkers', null, coworkersBody, index)}
      {:else if id === 'calls' && inbox.calls}
        {@const calls = inbox.calls}
        {#snippet callsBody()}
          {#if calls.upcoming.length === 0 && calls.recaps.length === 0}
            {@render empty(m.dashboard_calls_empty(), 'dashboard-calls-empty')}
          {:else}
            <ul class={list}>
              {#each calls.upcoming as c (c.callId)}
                {@render linked(c.href, c.title, c.state === 'scheduled' ? whenDay(c.at) : m.dashboard_calls_live(), 'dashboard-call', c.state === 'scheduled' ? 'info' : 'attention')}
              {/each}
              {#each calls.recaps as r (r.callId)}
                {@render linked(r.href, `${m.dashboard_calls_recap()}: ${r.title}`, r.recap, 'dashboard-call-recap', 'info')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('calls', null, callsBody, index)}
      {:else if id === 'today' && inbox.today}
        {@const today = inbox.today}
        {@const now = Date.now()}
        {@const nextKey = today.events.find((e) => !e.allDay && e.at && Date.parse(e.at) > now)?.key ?? null}
        {#snippet todayBody()}
          <!-- The calendar tile: the date on one side, the day's agenda on the other (stacked when narrow). -->
          <div class="tile-split tile-split-wide">
            <div class="flex min-w-0 flex-col">
              <p class="tile-sub">{weekday}</p>
              <p class="tile-figure tile-figure-xl my-2">{todayDate.getDate()}</p>
              <p class="text-[15px]">{monthName}</p>
              <p class="tile-sub" data-testid="dashboard-section-today-count">{m.dashboard_today_count({ count: today.events.length })}</p>
            </div>
            <ol class="flex min-w-0 flex-col justify-center gap-4">
              {#each today.events as e (e.key)}
                <li>
                  <a
                    href={appHref(e.href as Pathname)}
                    class="tile-event -mx-2 rounded-xl px-2 py-1 outline-none transition-colors hover:bg-(--tiles-raised) focus-visible:ring-2 focus-visible:ring-ring"
                    data-next={e.key === nextKey ? '' : undefined}
                    data-testid="dashboard-today-event"
                  >
                    <span class="tile-mono">{e.allDay ? m.dashboard_today_all_day() : when(e.at ?? e.end)}</span>
                    <span class="min-w-0">
                      <span class="tile-event-title block">{e.title}</span>
                      <span class="tile-sub block">{e.allDay ? '' : `${when(e.at ?? e.end)} – ${when(e.end)}`}</span>
                    </span>
                    {#if e.key === nextKey && e.at}<span class="tile-pill">{startsIn(e.at, now)}</span>{/if}
                  </a>
                </li>
              {/each}
            </ol>
          </div>
        {/snippet}
        {@render frame('today', null, todayBody, index)}
      {:else if id === 'email' && inbox.email}
        {@const email = inbox.email}
        {#snippet emailBody()}
          {#if email.unread === 0}
            {@render empty(m.dashboard_email_empty(), 'dashboard-email-empty')}
          {:else}
            <span class="sr-only" data-testid="dashboard-email-unread">{m.dashboard_email_unread({ count: email.unread })}</span>
            <ul class={list}>
              {#each email.newest as mail (mail.messageId)}
                {@render linked(mail.href, mail.subject, `${mail.from} · ${whenDay(mail.at)}`, 'dashboard-mail')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('email', email.unread > 0 ? { value: email.unread, sub: m.dashboard_figure_new() } : null, emailBody, index)}
      {:else if id === 'drive' && inbox.drive}
        {@const drive = inbox.drive}
        {#snippet driveBody()}
          {#if drive.added === 0}
            {@render empty(m.dashboard_drive_empty(), 'dashboard-drive-empty')}
          {:else}
            <span class="sr-only" data-testid="dashboard-drive-added">{m.dashboard_drive_added({ count: drive.added })}</span>
            <ul class={list}>
              {#each drive.newest as file (file.fileId)}
                {@render linked(file.href, file.name, whenDay(file.at), 'dashboard-drive-file', 'info')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('drive', drive.added > 0 ? { value: drive.added, sub: m.dashboard_figure_added() } : null, driveBody, index)}
      {:else if id === 'recap' && inbox.recap}
        {@const recap = inbox.recap}
        {#snippet recapBody()}
          {#if recap.latest}
            <div class="flex min-w-0 flex-col gap-2" data-testid="dashboard-recap-latest">
              <p class="text-[15px] leading-relaxed whitespace-pre-line" data-testid="dashboard-recap-text">{recap.latest.text}</p>
              <p class="tile-mono">{m.dashboard_recap_of({ when: dateTime.format(new Date(recap.latest.at)) })}</p>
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
            <p class="tile-sub" data-testid="dashboard-recap-next">{m.dashboard_recap_next({ when: dateTime.format(new Date(recap.nextAt)) })}</p>
          {/if}
          {#if recapRun}
            <p class="tile-sub" role="status" data-testid="dashboard-recap-run-result">{recapRun}</p>
          {/if}
          <!-- Forms are flex boxes so their buttons sit on the same line as the links beside them. -->
          <div class="mt-auto flex flex-wrap items-center gap-2">
            {#if recap.enabled}
              <form method="POST" action="{resolve('/')}?/recapRunNow" use:enhance={recapSubmit} class="flex">
                <button type="submit" class={softPill} data-testid="dashboard-recap-run-now">{m.dashboard_recap_run_now()}</button>
              </form>
            {/if}
          </div>
          {#if recap.enabled}
            <p class="tile-sub" data-testid="dashboard-recap-run-now-hint">{m.dashboard_recap_run_now_hint()}</p>
          {/if}
        {/snippet}
        {@render frame('recap', null, recapBody, index)}
      {:else if id === 'security' && inbox.security}
        {@const security = inbox.security}
        {@const open = security.critical + security.attention}
        {#snippet securityBody()}
          <!-- Numbers, no score: what could not be checked is said, never counted as fine. -->
          <ul class={list}>
            {@render linked(
              security.href,
              security.checkedAt === null
                ? m.security_never_checked()
                : open > 0
                  ? m.dashboard_security_open({ critical: security.critical, attention: security.attention })
                  : m.dashboard_security_none(),
              [
                security.unknown > 0 ? m.dashboard_security_unknown({ count: security.unknown }) : null,
                security.checkedAt ? m.security_last_checked({ when: dateTime.format(new Date(security.checkedAt)) }) : null,
              ]
                .filter(Boolean)
                .join(' · '),
              'dashboard-security',
              security.critical > 0 ? 'bad' : security.attention > 0 ? 'attention' : 'info',
            )}
          </ul>
        {/snippet}
        {@render frame('security', security.checkedAt !== null && open > 0 ? { value: open, sub: m.dashboard_figure_findings() } : null, securityBody, index)}
      {:else if id === 'brain'}
        {#snippet brainBody()}
          <!-- The company at a glance: projects, this week's closures, the next date, activity (owner 2026-12-20). -->
          <CompanyGlance patterns={dashboard.patterns} live={brainLive} />
          <!-- Lightning question + patterns, ported from eigenMesh (fetched on mount). -->
          <BrainSlot live={brainLive} />
        {/snippet}
        {@render frame('brain', null, brainBody, index)}
      {/if}
    {/each}
  </div>
</PageFrame>
</div>

{#snippet needsYouBody()}
  <div id="needs-you" class="flex min-w-0 scroll-mt-6 flex-col gap-2" data-testid="overview-approvals">
    <span class="sr-only">{m.dashboard_needs_you_count({ count: needsYou })}</span>
    {#if lastDone}
      <div class="{itemRow} text-(--tiles-soft)" data-testid="dashboard-done-notice" role="status">
        <span class="min-w-0 wrap-break-word">{m.dashboard_done_notice()}</span>
        <form method="POST" action="{resolve('/')}?/inboxUndone" use:enhance={undoSubmit} class="flex">
          <input type="hidden" name="kind" value={lastDone.kind} />
          <input type="hidden" name="id" value={lastDone.id} />
          <button type="submit" class={softPill} data-testid="dashboard-done-undo">{m.dashboard_done_undo()}</button>
        </form>
      </div>
    {/if}
    {#if doneError}
      <ErrorNotice class="text-sm" error={doneError} attempted="Ticking off an item in Needs you" />
    {/if}
    {#if needsYou === 0}
      {@render empty(m.dashboard_nothing_waiting(), 'dashboard-needs-you-empty')}
    {:else}
      <ul class={list} data-testid="dashboard-tasks">
        {#if providerMissing}
          <!-- Set-up steps (owner 2026-12-20): an item here, not a banner over the dashboard. -->
          <li class={itemRow} data-testid="dashboard-provider-notice">
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('attention')}
              {@render lines(m.dashboard_provider_title(), m.dashboard_provider_body())}
            </span>
            <a href={resolve('/settings/llm')} class="{inkPill} ml-auto" data-testid="dashboard-provider-connect">{m.dashboard_provider_connect()}</a>
          </li>
        {/if}
        {#if mailMissing}
          <!-- Sign-in codes go out by email: without a sender nobody gets back in by code (passkeys still work). -->
          <li class={itemRow} data-testid="dashboard-mail-notice">
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('attention')}
              {@render lines(m.dashboard_mail_title(), m.dashboard_mail_body())}
            </span>
            <a href={resolve('/m/email/setup')} class="{inkPill} ml-auto" data-testid="dashboard-mail-setup">{m.dashboard_mail_setup()}</a>
          </li>
        {/if}
        {#if dashboard.backup}
          <li class={itemRow} data-testid="overview-backup-notice" data-kind={dashboard.backup.kind}>
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('bad')}
              {@render lines(dashboard.backup.text, '')}
            </span>
            <a href={resolve('/settings/backups')} class="{inkPill} ml-auto">{m.dashboard_open_backups()}</a>
          </li>
        {/if}
        {#if dashboard.update}
          <li class={itemRow} data-testid="overview-update-notice" data-kind={dashboard.update.kind}>
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('bad')}
              {@render lines(dashboard.update.text, '')}
            </span>
            <a href={resolve('/settings/updates')} class="{inkPill} ml-auto">{m.dashboard_open_updates()}</a>
          </li>
        {/if}
        <!-- Tasks other members gave this person, what happened on the ones they gave out, and their own due reminders. -->
        {#each tasks.assignedToMe as task (task.id)}
          <li class={itemRow} data-testid="dashboard-task-assigned">
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('attention')}
              {@render lines(task.title, `${metaLine(task)}${task.context ? ` · ${task.context}` : ''}`)}
            </span>
            <span class="ml-auto flex shrink-0 items-center gap-1.5">
              <a href="{tasksPage}#assigned-{task.id}" class={softPill}>{m.dashboard_open()}</a>
              <form method="POST" action="{tasksPage}?/complete" use:enhance class="flex">
                <input type="hidden" name="task_id" value={task.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-task-done">{m.dashboard_task_done()}</button>
              </form>
            </span>
          </li>
        {/each}
        {#each tasks.updates as task (task.id)}
          <li class={itemRow} data-testid="dashboard-task-update">
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('info')}
              {@render lines(updateLine(task), metaLine(task))}
            </span>
            <span class="ml-auto flex shrink-0 items-center gap-1.5">
              <a href="{tasksPage}#assigned-{task.id}" class={softPill}>{m.dashboard_open()}</a>
              <form method="POST" action="{tasksPage}?/seen" use:enhance class="flex">
                <input type="hidden" name="task_id" value={task.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-task-seen">{m.dashboard_task_seen()}</button>
              </form>
            </span>
          </li>
        {/each}
        {#each reminders as reminder (reminder.id)}
          <li class={itemRow} data-testid="dashboard-reminder">
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('attention')}
              {@render lines(reminder.title, `${dueLine(reminder)}${reminder.note ? ` · ${reminder.note}` : ''}`)}
            </span>
            <span class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
              <a href="{remindersPage}#reminder-{reminder.id}" class={softPill}>{m.dashboard_open()}</a>
              <form method="POST" action="{remindersPage}?/snooze" use:enhance class="flex">
                <input type="hidden" name="reminder_id" value={reminder.id} />
                <input type="hidden" name="minutes" value={DASHBOARD_SNOOZE_MINUTES} />
                <button type="submit" class={softPill} title={m.dashboard_reminder_snooze_title()} data-testid="dashboard-reminder-snooze"
                  >{m.dashboard_reminder_later()}</button
                >
              </form>
              {#if reminder.due && reminder.due.count > 1}
                <form method="POST" action="{remindersPage}?/complete" use:enhance class="flex">
                  <input type="hidden" name="reminder_id" value={reminder.id} />
                  <input type="hidden" name="all" value="1" />
                  <button type="submit" class={softPill} data-testid="dashboard-reminder-done-all"
                    >{m.dashboard_reminder_done_all({ count: reminder.due.count })}</button
                  >
                </form>
              {/if}
              <form method="POST" action="{remindersPage}?/complete" use:enhance class="flex">
                <input type="hidden" name="reminder_id" value={reminder.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-reminder-done">{m.dashboard_task_done()}</button>
              </form>
            </span>
          </li>
        {/each}
        {#each coworkerNotices as notice (notice.run.id)}
          <li class={itemRow} data-testid="dashboard-coworker-notice" data-status={notice.run.status}>
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot(notice.run.status === 'done' ? 'info' : 'attention')}
              {@render lines(
                m.coworkers_notice_line({ name: notice.coworker.name, trigger: triggerLabel(notice.run.triggerKind), status: statusLabel(notice.run) }),
                when(notice.at),
              )}
            </span>
            <span class="ml-auto flex shrink-0 items-center gap-1.5">
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a server-built link (the post, the task or the profile) -->
              <a href={notice.href} class={softPill} data-testid="dashboard-coworker-notice-open">{m.coworkers_notice_open()}</a>
              <form method="POST" action="{resolve('/(nucleus)/settings/org/[id]', { id: notice.coworker.id })}?/noticeSeen" use:enhance class="flex">
                <input type="hidden" name="run_id" value={notice.run.id} />
                <button type="submit" class={inkPill} data-testid="dashboard-coworker-notice-seen">{m.coworkers_notice_seen()}</button>
              </form>
            </span>
          </li>
        {/each}
        {#each decisionQuestions as question (question.id)}
          <li class={itemRow} data-testid="dashboard-decision-question" data-kind={question.kind}>
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('attention')}
              {@render lines(question.question, `${question.title} · ${when(question.askedAt)}`)}
            </span>
            <!-- One answer from the closed set: decisions.answer, logged as the human label. -->
            <span class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
              <form method="POST" action="{resolve('/')}?/decisionAnswer" use:enhance class="flex shrink-0 flex-wrap items-center gap-1.5">
                <input type="hidden" name="decision_id" value={question.id} />
                {#each question.choices as option, i (option.choice)}
                  <button type="submit" name="choice" value={option.choice} class={i === 0 ? inkPill : softPill} data-testid="dashboard-decision-answer"
                    >{option.label}</button
                  >
                {/each}
              </form>
              {@render doneButton('decision', question.id)}
            </span>
          </li>
        {/each}
        {#each moduleNotices as notice (notice.kind === 'module_sharing' ? 'sharing' : `${notice.kind}:${notice.moduleId}`)}
          <li class={itemRow} data-testid="dashboard-module-notice" data-kind={notice.kind}>
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('attention')}
              {@render lines(
                notice.kind === 'module_deploy_needs_admin'
                  ? m.dashboard_module_deploy_waiting({ name: notice.name, commit: notice.commit.slice(0, 12) })
                  : notice.sentence,
                '',
              )}
            </span>
            {#if notice.kind === 'module_sharing'}
              <form method="POST" action="{resolve('/settings/modules/company')}?/acceptSharing" use:enhance class="ml-auto flex">
                <button type="submit" class={inkPill} data-testid="dashboard-module-sharing-ok">{m.dashboard_module_sharing_ok()}</button>
              </form>
            {:else}
              <span class="ml-auto flex shrink-0 items-center gap-1.5">
                <a href={resolve('/settings/modules/company')} class={softPill} data-testid="dashboard-module-open">{m.dashboard_open()}</a>
                {@render doneButton('module', moduleNoticeId(notice))}
              </span>
            {/if}
          </li>
        {/each}
        {#each overview.approvals as approval (approval.id)}
          <li class={itemRow}>
            <span class="flex min-w-0 flex-1 items-center gap-3">
              {@render dot('attention')}
              {@render lines(approval.text, '')}
            </span>
            <!-- Decided here (owner/admin) or in the conversation that raised it; Done only takes it off my list. -->
            <span class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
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
                <button type="button" onclick={() => assistant.openPanel('chat')} class={inkPill} data-testid="overview-approval-review"
                  >{m.dashboard_approval_review()}</button
                >
              {/if}
              {@render doneButton('approval', approval.id)}
            </span>
          </li>
          {#if approvalError?.id === approval.id}
            <li class="py-2">
              <ErrorNotice class="text-xs" error={approvalError.message} attempted={`Deciding the approval for ${approval.text} on the dashboard (Needs you)`} />
            </li>
          {/if}
        {/each}
      </ul>
      {#if overview.approvals.length > 0 && !assistant}
        <p class="tile-sub" data-testid="overview-approvals-assistant-off">
          {m.dashboard_approvals_brain_off()}{#if canManagePlugins}
            {m.dashboard_approvals_switch_on()} <a
              href={resolve('/settings/modules')}
              class="underline underline-offset-2 outline-none hover:text-(--tiles-ink) focus-visible:ring-2 focus-visible:ring-ring"
              >{m.dashboard_settings_plugins()}</a
            >.{/if}
        </p>
      {/if}
      {#if dashboard.questionsForMe.length > 0}
        <!-- Questions colleagues asked me, answerable here (wish f3fc516e). -->
        <DashboardQuestionsCard questions={dashboard.questionsForMe}>
          {#snippet done(id)}{@render doneButton('question', id)}{/snippet}
        </DashboardQuestionsCard>
      {/if}
    {/if}
  </div>
{/snippet}
