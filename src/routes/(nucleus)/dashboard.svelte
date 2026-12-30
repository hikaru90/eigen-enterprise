<script lang="ts">
  import { Heading, Text } from '$lib/components/ui/typography'
  import * as Item from '$lib/components/ui/item'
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
  import { browser } from '$app/environment'
  import { resolve } from '$app/paths'
  import { canOpen, type Capabilities } from '$lib/access/capabilities'
  import { postApprovalDecision, type ApprovalDecision } from '$lib/chat/approvals-client'
  import { assistantIfOn } from '$lib/components/assistant/context'
  import DashboardQuestionsCard from '$lib/components/dashboard-questions-card.svelte'
  import CompanyGlance from '$lib/components/dashboard/company-glance.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import BrainPatterns from '$lib/components/memory/brain-patterns.svelte'
  import LightningCard from '$lib/components/memory/lightning-card.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { statusLabel, triggerLabel } from '$lib/coworkers/run-format'
  import { DashboardReads, greetingAt, type DayPart } from '$lib/dashboard/dashboard-reads.svelte'
  import { moduleNoticeId, type DoneKind } from '$lib/dashboard/needs-you-done'
  import { isSection, moveSection, placeSection, SECTION_FOCUS_PARAM, SECTION_MODULE, SECTION_WIDTHS, sectionLayout, sectionSpans, sectionWidth, type SectionId, type SectionPrefs, type SectionWidth } from '$lib/dashboard/sections'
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
   * Switching modules on or off is not here: that is Settings → Modules, admins only.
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
    reads = null,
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
    /** The tab's kept reads (lib/dashboard/dashboard-reads.svelte.ts): a revisit shows the greeting line and the brain's tile at once. */
    reads?: DashboardReads | null
  } = $props()
  // Without the tab's (a harness, the server render): this mount's own, with what came along with the page.
  // svelte-ignore state_referenced_locally
  const kept = reads ?? new DashboardReads().seed(dashboard.ready)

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
  const setWidth = (id: SectionId, width: SectionWidth) =>
    changeSections({ ...prefs, widths: { ...prefs.widths, [id]: width } })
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
  // The grid follows the page's own width: one column, two from @2xl, four from @5xl (a quarter
  // tile is never narrower than half a two-column row). Each section's span comes from the rows the
  // shown sections make (sectionSpans, 12 tracks): a row that is not full stretches its sections, so
  // no column is ever left empty (owner 2026-12-21: "it looks unfinished and honestly it looks broken").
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
  // Decision questions asked of this person: Clef was unsure, the person answers from the closed set (CB2, decisions.answer).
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
   * the browser's clock (structure, no model); the server's render goes by the person's time zone. A line
   * already written comes with the page; for one still to be written its room is held (greetingRoom).
   */
  const greetingTitle: Record<DayPart, (name: string | null) => string> = {
    morning: (name) => (name ? m.dashboard_greeting_morning({ name }) : m.dashboard_greeting_morning_plain()),
    afternoon: (name) => (name ? m.dashboard_greeting_afternoon({ name }) : m.dashboard_greeting_afternoon_plain()),
    evening: (name) => (name ? m.dashboard_greeting_evening({ name }) : m.dashboard_greeting_evening_plain()),
  }
  // The line for now, kept for the tab (dashboard-reads.svelte.ts): coming back shows it at once
  // instead of swapping the header after the page is in. The browser's clock only (null on the server).
  // svelte-ignore state_referenced_locally
  const greetingFor = greetingLive && !providerMissing ? (browser ? greetingAt(new Date()) : dashboard.ready.at) : null
  const greetingRead = greetingFor ? kept.greeting(greetingFor) : null
  onMount(() => {
    void greetingRead?.ensure()
  })
  const greeting = $derived<{ part: DayPart; line: string } | null>(
    greetingFor && greetingRead?.value?.status === 'written' && greetingRead.value.line ? { part: greetingFor.part, line: greetingRead.value.line } : null,
  )
  /** The line's usual two lines (three on a phone) are held from the start: writing it moves nothing below. */
  const greetingRoom = greetingFor ? 'min-h-[calc(var(--title-row-h)+3.75rem)] @lg:min-h-[calc(var(--title-row-h)+2.5rem)]' : ''
  // The plain header stays on a failure; the reason is kept on the header for whoever looks (never canned text).
  const greetingError = $derived(greetingRead?.error?.detail ?? null)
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
  const spansOn2 = $derived(sectionSpans(shownSections, (id) => sectionWidth(prefs, id), 2))
  const spansOn4 = $derived(sectionSpans(shownSections, (id) => sectionWidth(prefs, id), 4))

  /** The display shows at most two digits, like the website's. */
  const count = (n: number) => (n > 99 ? '99+' : String(n))

  /**
   * The Tiles look, round 3 (owner 2026-12-20): paper tiles with air (p-6, 24px between a title and
   * its content), dark text for what matters and grey only for the line under it, no dots, no
   * hairlines, no big numbers, nothing moving. Buttons are the app's Button (dark = the one main step).
   */
  /** A row: the line (a link to the item) with its quiet second line, actions at the end — they wrap under it, never squeeze it. */
  /** One item with its actions (owner 2026-12-20): its own raised card, so the text on the left and the
   *  buttons on the right read as one thing however far apart they sit. 12px round the 32px buttons. */
  const itemRow = 'flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl bg-(--tiles-raised) py-3 pr-3 pl-4'
  /** A list of item cards: 12px apart, the cards themselves separate them. Empty (no tasks) it takes no room. */
  const cardList = 'flex min-w-0 flex-col gap-3 [&:not(:has(>li))]:hidden'
  /** Set-up steps and warnings (owner 2026-12-21, Laws of UX — docs/design/laws-of-ux.md): one grid, each card a
   *  subgrid row, so every button starts on one edge at the widest button's width (Similarity), the text pads
   *  16px all round and the button sits 21px from top, bottom and right — (16 + 42px of text + 16 − 32) / 2 —
   *  so it is concentric (Common region); cards hold that 74px even with one line. Narrow tiles stack the
   *  button under its text. */
  const noticeList = 'grid min-w-0 grid-cols-1 gap-3 @sm:grid-cols-[minmax(0,1fr)_auto] @sm:gap-x-6'
  const noticeRow =
    'col-span-full flex min-w-0 flex-col items-start gap-3 rounded-2xl bg-(--tiles-raised) p-4 @sm:grid @sm:min-h-18.5 @sm:grid-cols-subgrid @sm:items-center @sm:pr-5.25'
  const noticeText = 'flex min-w-0 flex-col gap-0.5 self-stretch rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring'
  /** One loud button per group (Von Restorff): the first notice's is dark, the rest outline. */
  const leadNotice = $derived(mailMissing ? 'mail' : providerMissing ? 'provider' : dashboard.backup ? 'backup' : dashboard.update ? 'update' : null)
  const noticeVariant = (id: string) => (leadNotice === id ? 'default' : 'outline')
  const rowText = 'flex min-w-0 grow basis-56 flex-col gap-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md'
  /** A row that is itself a link: the whole line opens the item. */
  const linkRow =
    '-mx-3 flex min-w-0 flex-col gap-0.5 rounded-xl px-3 py-2 outline-none transition-colors hover:bg-(--tiles-raised) focus-visible:ring-2 focus-visible:ring-ring'
  /** The list around rows: space between them, no lines. Each row carries 8px above and below for its hover, taken back
   *  at the ends, so every tile's first line starts at the same height under its title. */
  const list = '-my-2 flex min-w-0 flex-col gap-2'
  const actions = 'ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2'
  const headButton =
    'grid size-8 shrink-0 place-items-center rounded-full text-(--tiles-soft) outline-none transition-colors hover:bg-(--tiles-raised) hover:text-(--tiles-ink) focus-visible:ring-2 focus-visible:ring-ring'

  // Today: the next event that has not started yet gets the cobalt rule and an "in 3 h" pill.
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'narrow' })
  const startsIn = (iso: string, now: number) => {
    const minutes = Math.round((Date.parse(iso) - now) / 60_000)
    return minutes < 60 ? relative.format(minutes, 'minute') : relative.format(Math.round(minutes / 60), 'hour')
  }
  /** The recap's own time, after its text ("Sat 18:00"). */
  const shortWhen = (iso: string) => whenDay(iso)

  /** When a call took place: its day and start to end ("Mon, 21 Dec, 14:00 – 14:45"). */
  const tookPlace = (startedAt: string, endedAt: string | null) =>
    endedAt ? dateTime.formatRange(new Date(startedAt), new Date(endedAt)) : dateTime.format(new Date(startedAt))
  /** Who was in a call, by name (guests marked): the first three, then how many more. */
  const PEOPLE_SHOWN = 3
  const peopleLine = (people: { name: string; guest: boolean }[]) => {
    const names = people.slice(0, PEOPLE_SHOWN).map((p) => (p.guest ? m.dashboard_calls_guest({ name: p.name }) : p.name))
    const more = people.length - PEOPLE_SHOWN
    return more > 0 ? `${names.join(', ')} ${m.dashboard_calls_people_more({ count: more })}` : names.join(', ')
  }
</script>

<!-- One section's tile: title (dark) with a small count, then the tools top right — its own step,
     move, Open, width — and 24px of air before the content. -->
{#snippet frame(id: SectionId, badge: number | null, body: import('svelte').Snippet, extra: import('svelte').Snippet | null = null)}
  {@const Icon = iconFor(id === 'security' ? id : (SECTION_MODULE[id] ?? 'dashboard'))}
  {@const width = sectionWidth(prefs, id)}
  {@const name = sectionName[id]()}
  {@const open = sectionHref(id)}
  <section
    class="tile @container h-full min-w-0 gap-6 p-6 @2xl:col-span-(--span-2) @5xl:col-span-(--span-4) {dragging === id ? 'opacity-50' : ''} {dragging && dropBefore === id ? 'ring-2 ring-ring' : ''} scroll-mt-4 {ringed === id ? 'ring-2 ring-ring' : ''}"
    style="--span-2: {spansOn2[id] ?? 12}; --span-4: {spansOn4[id] ?? 12}"
    data-span-2={spansOn2[id]}
    data-span-4={spansOn4[id]}
    data-focused={ringed === id ? 'true' : undefined}
    data-testid="dashboard-section-{id}"
    data-section-id={id}
    data-width={width}
    aria-label={name}
  >
    <div class="flex min-w-0 items-center gap-1">
      <Heading level={2} class="mr-auto gap-2.5">
        <Icon class="size-4 shrink-0 text-(--tiles-accent)" aria-hidden="true" strokeWidth={1.75} />
        <span class="min-w-0 wrap-break-word">{name}</span>
        {#if badge !== null && badge > 0}
          <Text size="small" class="font-normal text-(--tiles-soft) tabular-nums" data-testid="dashboard-section-{id}-count">{count(badge)}</Text>
        {/if}
      </Heading>
      {#if extra}{@render extra()}{/if}
      <button
        type="button"
        class="{headButton} cursor-grab touch-none active:cursor-grabbing"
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
      {#if open}
        <a href={open} class={headButton} aria-label={m.dashboard_open_section({ name })} title={m.dashboard_open_section({ name })} data-testid="dashboard-open-{id}">
          <ArrowUpRight class="size-4" aria-hidden="true" strokeWidth={1.75} />
        </a>
      {/if}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              {...props}
              type="button"
              class={headButton}
              aria-label={m.dashboard_section_width({ name })}
              title={m.dashboard_section_width({ name })}
              data-testid="dashboard-width-{id}"
            >
              <Settings2 class="size-4" aria-hidden="true" strokeWidth={1.75} />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" class="w-44" aria-label={m.dashboard_section_width({ name })} data-testid="dashboard-width-menu-{id}">
          <DropdownMenu.RadioGroup value={width}>
            {#each SECTION_WIDTHS as w (w)}
              <DropdownMenu.RadioItem value={w} closeOnSelect data-testid="dashboard-width-{id}-{w}" onSelect={() => setWidth(id, w)}>
                {widthName[w]()}
              </DropdownMenu.RadioItem>
            {/each}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
    {@render body()}
  </section>
{/snippet}

<!-- Nothing to show: one quiet line (owner 2026-12-20: calm when all is well). -->
{#snippet empty(text: string, testid: string)}
  <p class="type-body text-(--tiles-soft)" data-testid={testid}>{text}</p>
{/snippet}

<!-- A row's text: the line in dark, its second line in grey. -->
{#snippet lines(title: string, meta: string)}
  <span class="type-label wrap-break-word">{title}</span>
  {#if meta}<span class="text-sm wrap-break-word text-(--tiles-soft)">{meta}</span>{/if}
{/snippet}

{#snippet linked(href: string, title: string, meta: string, testid: string)}
  <li>
    <a href={appHref(href as Pathname)} class={linkRow} data-testid={testid}>
      {@render lines(title, meta)}
    </a>
  </li>
{/snippet}

<!-- Needs-you check-off (wish 10323d4d): "I have handled / taken note of it" — off my dashboard, decides nothing. A quiet ✓. -->
{#snippet doneButton(kind: DoneKind, id: string)}
  <form method="POST" action="{resolve('/')}?/inboxDone" use:enhance={doneSubmit(kind, id)} class="flex">
    <input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="id" value={id} />
    <Button type="submit" variant="ghost" size="icon" title={m.dashboard_done_title()} aria-label={m.dashboard_done_title()} data-testid="dashboard-item-done" data-kind={kind}>
      <Check class="size-4" aria-hidden="true" strokeWidth={1.75} />
    </Button>
  </form>
{/snippet}

<div class="flex-1 bg-(--tiles-ground) text-(--tiles-ink)">
<PageFrame testid="dashboard">
  <!-- The title slot (docs/design-system.md › Page frame): the greeting's row is the pane's first 80px row; Customize sits centred in it. -->
  <div class="flex min-w-0 flex-wrap items-start justify-between gap-x-3" data-page-head data-greeting={greeting ? greeting.part : 'plain'} data-greeting-error={greetingError ?? undefined}>
    <div class="min-w-0 {greetingRoom}"><PageHeader {title} description={subline} /></div>
    <Button variant="outline" class="mt-6" aria-pressed={customizing} onclick={() => (customizing = !customizing)} data-testid="dashboard-customize">
      <SlidersHorizontal class="size-4" aria-hidden="true" strokeWidth={1.75} />
      {customizing ? m.dashboard_customize_done() : m.dashboard_customize()}
    </Button>
  </div>

  {#if customizing}
    <!-- The person's own choice: show/hide and order (dashboard.set_sections). -->
    <section class="tile mt-8 gap-6 p-6" data-testid="dashboard-customize-panel" aria-label={m.dashboard_customize_title()}>
      <div>
        <Heading level={2}>{m.dashboard_customize_title()}</Heading>
        <p class="mt-1 text-sm text-(--tiles-soft)">{m.dashboard_customize_hint()}</p>
      </div>
      <ul class="flex min-w-0 flex-col gap-2">
        {#each customizable as s, i (s.id)}
          {@const name = sectionName[s.id]()}
          <li class={itemRow} data-testid="dashboard-customize-{s.id}" data-hidden={s.hidden}>
            <span class="min-w-0 type-body wrap-break-word {s.hidden ? 'text-(--tiles-soft) line-through' : ''}">{name}</span>
            <span class="flex shrink-0 items-center gap-1.5">
              <Button variant="outline" size="icon" aria-label={m.dashboard_section_up({ name })} disabled={i === 0} onclick={() => move(s.id, -1)}>
                <ArrowUp class="size-4" aria-hidden="true" strokeWidth={1.75} />
              </Button>
              <Button variant="outline" size="icon" aria-label={m.dashboard_section_down({ name })} disabled={i === customizable.length - 1} onclick={() => move(s.id, 1)}>
                <ArrowDown class="size-4" aria-hidden="true" strokeWidth={1.75} />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label={s.hidden ? m.dashboard_section_show({ name }) : m.dashboard_section_hide({ name })}
                onclick={() => toggleSection(s.id)}
                data-testid="dashboard-toggle-{s.id}"
              >
                {#if s.hidden}<EyeOff class="size-4" aria-hidden="true" strokeWidth={1.75} />{:else}<Eye class="size-4" aria-hidden="true" strokeWidth={1.75} />{/if}
              </Button>
            </span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
  {#if sectionsError}
    <ErrorNotice class="mt-2" testid="dashboard-sections-error" error={sectionsError} attempted="Saving your dashboard sections" />
  {/if}

  <div class="mt-10 grid min-w-0 grid-cols-1 gap-5 @2xl:grid-cols-12" data-testid="dashboard-sections">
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
            <ul class={list}>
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
            <ul class={list}>
              {#each work as w (w.runId)}
                {@render linked(w.href, `${w.coworkerName} · ${triggerLabel(w.trigger as never)}`, whenDay(w.at), 'dashboard-coworker-work')}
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
            <ul class={list}>
              {#each calls.upcoming as c (c.callId)}
                {@render linked(c.href, c.title, c.state === 'scheduled' ? whenDay(c.at) : m.dashboard_calls_live(), 'dashboard-call')}
              {/each}
              {#each calls.recaps as r (r.callId)}
                <!-- A call with a recap (owner 2026-12-21): who was in it, when, and one line on what it was about — never the recap. -->
                <li>
                  <a href={appHref(r.href as Pathname)} class={linkRow} data-testid="dashboard-call-recap">
                    <span class="type-body wrap-break-word">{m.dashboard_calls_recap()}: {r.title}</span>
                    <span class="text-sm wrap-break-word text-(--tiles-soft)" data-testid="dashboard-call-recap-meta"
                      >{tookPlace(r.startedAt, r.at)}{#if r.people.length > 0}{` · ${peopleLine(r.people)}`}{/if}</span
                    >
                    {#if r.topic}
                      <span class="text-sm wrap-break-word" data-testid="dashboard-call-recap-topic">{r.topic}</span>
                    {/if}
                  </a>
                </li>
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('calls', null, callsBody)}
      {:else if id === 'today' && inbox.today}
        {@const today = inbox.today}
        {@const now = Date.now()}
        {@const nextKey = today.events.find((e) => !e.allDay && e.at && Date.parse(e.at) > now)?.key ?? null}
        {#snippet todayBody()}
          <!-- What's on today, nothing else: time · a rule (cobalt for the next one) · what and until when. -->
          <ol class={list}>
            {#each today.events as e (e.key)}
              <li>
                <Item.Root
                  class="-mx-3 flex-nowrap items-start gap-3.5 rounded-xl"
                  data-next={e.key === nextKey ? '' : undefined}
                  data-testid="dashboard-today-event"
                >
                  {#snippet child({ props })}
                    <a href={appHref(e.href as Pathname)} {...props}>
                      <span class="w-12 shrink-0 type-small text-(--tiles-soft) tabular-nums">{e.allDay ? m.dashboard_today_all_day() : when(e.at ?? e.end)}</span>
                      <span class="w-0.5 shrink-0 self-stretch rounded-full {e.key === nextKey ? 'bg-(--tiles-accent)' : 'bg-(--tiles-track)'}" aria-hidden="true"></span>
                      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                        {@render lines(e.title, e.allDay ? '' : m.dashboard_today_until({ time: when(e.end) }))}
                        {#if e.key === nextKey && e.at}<span class="tile-pill mt-1.5 self-start">{startsIn(e.at, now)}</span>{/if}
                      </span>
                    </a>
                  {/snippet}
                </Item.Root>
              </li>
            {/each}
          </ol>
        {/snippet}
        {@render frame('today', null, todayBody)}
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
        {@render frame('email', email.unread, emailBody)}
      {:else if id === 'drive' && inbox.drive}
        {@const drive = inbox.drive}
        {#snippet driveBody()}
          {#if drive.added === 0}
            {@render empty(m.dashboard_drive_empty(), 'dashboard-drive-empty')}
          {:else}
            <p class="-mt-2 text-sm text-(--tiles-soft)" data-testid="dashboard-drive-added">{m.dashboard_drive_added({ count: drive.added })}</p>
            <ul class={list}>
              {#each drive.newest as file (file.fileId)}
                {@render linked(file.href, file.name, whenDay(file.at), 'dashboard-drive-file')}
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render frame('drive', null, driveBody)}
      {:else if id === 'recap' && inbox.recap}
        {@const recap = inbox.recap}
        {#snippet recapRefresh()}
          {#if recap.enabled}
            <!-- recap.run_now: write today's recap now (owner 2026-12-20: "Refresh", top right, no hint). -->
            <form method="POST" action="{resolve('/')}?/recapRunNow" use:enhance={recapSubmit} class="mr-1 flex">
              <Button type="submit" variant="outline" title={m.dashboard_recap_run_now_hint()} data-testid="dashboard-recap-run-now">{m.dashboard_recap_refresh()}</Button>
            </form>
          {/if}
        {/snippet}
        {#snippet recapBody()}
          {#if recap.latest}
            <!-- The recap's text, its time at the end of it — no separate lines for when. -->
            <p class="type-body whitespace-pre-line" data-testid="dashboard-recap-text">
              {recap.latest.text} <span class="type-small whitespace-nowrap text-(--tiles-soft)">{shortWhen(recap.latest.at)}</span>
            </p>
          {:else}
            {@render empty(!recap.enabled ? m.dashboard_recap_off() : recap.nextAt ? m.dashboard_recap_empty_next({ when: dateTime.format(new Date(recap.nextAt)) }) : m.dashboard_recap_no_zone(), 'dashboard-recap-empty')}
          {/if}
          {#if recapRun}
            <p class="text-sm text-(--tiles-soft)" role="status" data-testid="dashboard-recap-run-result">{recapRun}</p>
          {/if}
        {/snippet}
        {@render frame('recap', null, recapBody, recapRefresh)}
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
            )}
          </ul>
        {/snippet}
        {@render frame('security', security.checkedAt === null ? null : open, securityBody)}
      {:else if id === 'brain'}
        {#snippet brainBody()}
          <!-- Three groups, further apart than the lines inside each (Laws of UX: proximity). -->
          <div class="flex min-w-0 flex-col gap-9">
          {#if brainLive}
            <!-- The lightning question first (owner 2026-12-20), straight in the section: no box of its own, the yellow mark is its AI accent (owner 2026-12-21). -->
            <LightningCard flat kept={kept.lightning} />
          {/if}
          <!-- The company at a glance: three readings, then the leading projects. -->
          <CompanyGlance live={brainLive} kept={kept.glance} />
          {#if brainLive}
            <!-- What the brain noticed in your thoughts (kept, owner 2026-12-20: "the patterns are fine"), on the tile's neutral ground (2026-12-21). -->
            <BrainPatterns limit={2} flat kept={kept.patterns} />
          {/if}
          </div>
        {/snippet}
        {@render frame('brain', null, brainBody)}
      {/if}
    {/each}
  </div>
</PageFrame>
</div>

{#snippet needsYouBody()}
  <div id="needs-you" class="flex min-w-0 scroll-mt-6 flex-col gap-4" data-testid="overview-approvals">
    <span class="sr-only">{m.dashboard_needs_you_count({ count: needsYou })}</span>
    {#if lastDone}
      <div class="{itemRow} text-(--tiles-soft)" data-testid="dashboard-done-notice" role="status">
        <span class="min-w-0 text-sm wrap-break-word">{m.dashboard_done_notice()}</span>
        <form method="POST" action="{resolve('/')}?/inboxUndone" use:enhance={undoSubmit} class="flex">
          <input type="hidden" name="kind" value={lastDone.kind} />
          <input type="hidden" name="id" value={lastDone.id} />
          <Button type="submit" variant="outline" data-testid="dashboard-done-undo">{m.dashboard_done_undo()}</Button>
        </form>
      </div>
    {/if}
    {#if doneError}
      <ErrorNotice class="text-sm" error={doneError} attempted="Ticking off an item in Needs you" />
    {/if}
    {#if needsYou === 0}
      {@render empty(m.dashboard_nothing_waiting(), 'dashboard-needs-you-empty')}
    {:else}
      {#if leadNotice}
        <ul class={noticeList} data-testid="dashboard-notices">
          {#if mailMissing}
            <!-- Set-up steps (owner 2026-12-20): an item here, not a banner over the dashboard. Email first: without a
                 sender sign-in codes never go out, so nobody gets back in by code (passkeys still work). -->
            <li class={noticeRow} data-testid="dashboard-mail-notice">
              <a href={resolve('/m/email/setup')} class={noticeText}>{@render lines(m.dashboard_mail_title(), m.dashboard_mail_body())}</a>
              <Button href={resolve('/m/email/setup')} variant={noticeVariant('mail')} class="@sm:w-full" data-testid="dashboard-mail-setup">{m.dashboard_mail_setup()}</Button>
            </li>
          {/if}
          {#if providerMissing}
            <li class={noticeRow} data-testid="dashboard-provider-notice">
              <a href={resolve('/settings/llm')} class={noticeText}>{@render lines(m.dashboard_provider_title(), m.dashboard_provider_body())}</a>
              <Button href={resolve('/settings/llm')} variant={noticeVariant('provider')} class="@sm:w-full" data-testid="dashboard-provider-connect">{m.dashboard_provider_connect()}</Button>
            </li>
          {/if}
          {#if dashboard.backup}
            <li class={noticeRow} data-testid="overview-backup-notice" data-kind={dashboard.backup.kind}>
              <a href={resolve('/settings/backups')} class={noticeText}><span class="type-label wrap-break-word text-destructive">{dashboard.backup.text}</span></a>
              <Button href={resolve('/settings/backups')} variant={noticeVariant('backup')} class="@sm:w-full">{m.dashboard_open_backups()}</Button>
            </li>
          {/if}
          {#if dashboard.update}
            <li class={noticeRow} data-testid="overview-update-notice" data-kind={dashboard.update.kind}>
              <a href={resolve('/settings/updates')} class={noticeText}><span class="type-label wrap-break-word text-destructive">{dashboard.update.text}</span></a>
              <Button href={resolve('/settings/updates')} variant={noticeVariant('update')} class="@sm:w-full">{m.dashboard_open_updates()}</Button>
            </li>
          {/if}
        </ul>
      {/if}
      <ul class={cardList} data-testid="dashboard-tasks">
        <!-- Tasks other members gave this person (the title opens it), what happened on the ones they gave out, and their own due reminders. -->
        {#each tasks.assignedToMe as task (task.id)}
          <li class={itemRow} data-testid="dashboard-task-assigned">
            <a href="{tasksPage}#assigned-{task.id}" class={rowText} data-testid="dashboard-task-open">{@render lines(task.title, `${metaLine(task)}${task.context ? ` · ${task.context}` : ''}`)}</a>
            <span class={actions}>
              <form method="POST" action="{tasksPage}?/complete" use:enhance class="flex">
                <input type="hidden" name="task_id" value={task.id} />
                <Button type="submit" data-testid="dashboard-task-done">{m.dashboard_task_done()}</Button>
              </form>
            </span>
          </li>
        {/each}
        {#each tasks.updates as task (task.id)}
          <li class={itemRow} data-testid="dashboard-task-update">
            <a href="{tasksPage}#assigned-{task.id}" class={rowText} data-testid="dashboard-task-open">{@render lines(updateLine(task) ?? task.title, metaLine(task))}</a>
            <span class={actions}>
              <form method="POST" action="{tasksPage}?/seen" use:enhance class="flex">
                <input type="hidden" name="task_id" value={task.id} />
                <Button type="submit" variant="outline" data-testid="dashboard-task-seen">{m.dashboard_task_seen()}</Button>
              </form>
            </span>
          </li>
        {/each}
        {#each reminders as reminder (reminder.id)}
          <li class={itemRow} data-testid="dashboard-reminder">
            <a href="{remindersPage}#reminder-{reminder.id}" class={rowText} data-testid="dashboard-reminder-open">{@render lines(reminder.title, `${dueLine(reminder)}${reminder.note ? ` · ${reminder.note}` : ''}`)}</a>
            <span class={actions}>
              <form method="POST" action="{remindersPage}?/snooze" use:enhance class="flex">
                <input type="hidden" name="reminder_id" value={reminder.id} />
                <input type="hidden" name="minutes" value={DASHBOARD_SNOOZE_MINUTES} />
                <Button type="submit" variant="outline" title={m.dashboard_reminder_snooze_title()} data-testid="dashboard-reminder-snooze">{m.dashboard_reminder_later()}</Button>
              </form>
              {#if reminder.due && reminder.due.count > 1}
                <form method="POST" action="{remindersPage}?/complete" use:enhance class="flex">
                  <input type="hidden" name="reminder_id" value={reminder.id} />
                  <input type="hidden" name="all" value="1" />
                  <Button type="submit" variant="outline" data-testid="dashboard-reminder-done-all">{m.dashboard_reminder_done_all({ count: reminder.due.count })}</Button>
                </form>
              {/if}
              <form method="POST" action="{remindersPage}?/complete" use:enhance class="flex">
                <input type="hidden" name="reminder_id" value={reminder.id} />
                <Button type="submit" data-testid="dashboard-reminder-done">{m.dashboard_task_done()}</Button>
              </form>
            </span>
          </li>
        {/each}
        {#each coworkerNotices as notice (notice.run.id)}
          <li class={itemRow} data-testid="dashboard-coworker-notice" data-status={notice.run.status}>
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a server-built link (the post, the task or the profile) -->
            <a href={notice.href} class={rowText} data-testid="dashboard-coworker-notice-open"
              >{@render lines(m.coworkers_notice_line({ name: notice.coworker.name, trigger: triggerLabel(notice.run.triggerKind), status: statusLabel(notice.run) }), when(notice.at))}</a
            >
            <span class={actions}>
              <form method="POST" action="{resolve('/(nucleus)/settings/org/[id]', { id: notice.coworker.id })}?/noticeSeen" use:enhance class="flex">
                <input type="hidden" name="run_id" value={notice.run.id} />
                <Button type="submit" variant="outline" data-testid="dashboard-coworker-notice-seen">{m.coworkers_notice_seen()}</Button>
              </form>
            </span>
          </li>
        {/each}
        {#each decisionQuestions as question (question.id)}
          <li class={itemRow} data-testid="dashboard-decision-question" data-kind={question.kind}>
            <span class={rowText}>{@render lines(question.question, `${question.title} · ${when(question.askedAt)}`)}</span>
            <!-- One answer from the closed set: decisions.answer, logged as the human label. -->
            <span class={actions}>
              <form method="POST" action="{resolve('/')}?/decisionAnswer" use:enhance class="flex shrink-0 flex-wrap items-center gap-2">
                <input type="hidden" name="decision_id" value={question.id} />
                {#each question.choices as option, i (option.choice)}
                  <Button type="submit" name="choice" value={option.choice} variant={i === 0 ? 'default' : 'outline'} data-testid="dashboard-decision-answer">{option.label}</Button>
                {/each}
              </form>
              {@render doneButton('decision', question.id)}
            </span>
          </li>
        {/each}
        {#each moduleNotices as notice (notice.kind === 'module_sharing' ? 'sharing' : `${notice.kind}:${notice.moduleId}`)}
          <li class={itemRow} data-testid="dashboard-module-notice" data-kind={notice.kind}>
            <!-- A company module's id in the kernel is x-<id>; its row on the page is plugin-<that id>. -->
            <a href={notice.kind === 'module_sharing' ? resolve('/settings/modules') : `${resolve('/settings/modules')}#plugin-x-${notice.moduleId}`} class={rowText} data-testid="dashboard-module-open"
              >{@render lines(
                notice.kind === 'module_deploy_needs_admin'
                  ? m.dashboard_module_deploy_waiting({ name: notice.name, commit: notice.commit.slice(0, 12) })
                  : notice.sentence,
                '',
              )}</a
            >
            <span class={actions}>
              {#if notice.kind === 'module_sharing'}
                <form method="POST" action="{resolve('/settings/modules')}?/acceptSharing" use:enhance class="flex">
                  <Button type="submit" data-testid="dashboard-module-sharing-ok">{m.dashboard_module_sharing_ok()}</Button>
                </form>
              {:else}
                {@render doneButton('module', moduleNoticeId(notice))}
              {/if}
            </span>
          </li>
        {/each}
        {#each overview.approvals as approval (approval.id)}
          <li class={itemRow}>
            <span class={rowText}>{@render lines(approval.text, approval.by ? `${m.dashboard_approval_kind()} · ${approval.by}` : m.dashboard_approval_kind())}</span>
            <!-- Decided here (owner/admin) or in the conversation that raised it; ✓ only takes it off my list. -->
            <span class={actions}>
              {#if canManagePlugins}
                <Button onclick={() => decideApproval(approval.id, 'approved')} disabled={decidingApproval !== null} data-testid="overview-approval-approve">{m.ui_approval_approve()}</Button>
                <Button variant="outline" onclick={() => decideApproval(approval.id, 'denied')} disabled={decidingApproval !== null} data-testid="overview-approval-deny">{m.ui_approval_deny()}</Button>
              {/if}
              {#if assistant}
                <Button variant={canManagePlugins ? 'outline' : 'default'} onclick={() => assistant.openApproval(approval.id)} data-testid="overview-approval-review">{m.dashboard_approval_review()}</Button>
              {/if}
              {@render doneButton('approval', approval.id)}
            </span>
          </li>
          {#if approvalError?.id === approval.id}
            <li>
              <ErrorNotice class="text-xs" error={approvalError.message} attempted={`Deciding the approval for ${approval.text} on the dashboard (Needs you)`} />
            </li>
          {/if}
        {/each}
      </ul>
      {#if overview.approvals.length > 0 && !assistant}
        <p class="text-sm text-(--tiles-soft)" data-testid="overview-approvals-assistant-off">
          {m.dashboard_approvals_brain_off()} {#if canManagePlugins}{m.dashboard_approvals_switch_on()} <a
              href={resolve('/settings/modules')}
              class="text-(--tiles-ink) underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
