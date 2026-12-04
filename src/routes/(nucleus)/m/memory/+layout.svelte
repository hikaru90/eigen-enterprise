<script lang="ts">
  import type { LayoutData } from './$types'
  import { onMount, type Snippet } from 'svelte'
  import { page } from '$app/state'
  import { enterPrivateAnalyticsSurface } from '$lib/analytics/posthog-client'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import {
    activeBrainLink,
    activeMemorySurfaceTab,
    brainLinks,
    MEMORY_TABS,
    memorySection,
  } from '$lib/memory/memory-surface-nav'
  import { m } from '$lib/paraglide/messages.js'
  import MemoryPrivacyNote from './memory-privacy-note.svelte'

  let { data, children }: { data: LayoutData; children: Snippet } = $props()

  /**
   * One frame, four kinds of page under /m/memory (memory-surface-nav.ts, wish b3333130):
   * the Projects area (Tasks · Projects tabs), the company brain's own pages (titled
   * "Company brain", its sub-pages as tabs), and the questions and reminders pages
   * (their own title, no tabs: questions belong to Messages now).
   */
  const section = $derived(memorySection(page.url.pathname))
  const projectTabs = MEMORY_TABS.map((t) => ({ id: t.id, label: t.label(), href: t.href }))
  const brainTabs = $derived(
    data.shell ? brainLinks(data.shell.capabilities).map((l) => ({ id: l.id, label: l.label(), href: l.href })) : [],
  )
  const header = $derived(
    section === 'projects'
      ? {
          title: m.projects_title(),
          part: 'memory',
          tabs: projectTabs,
          current: activeMemorySurfaceTab(page.url.pathname),
          navLabel: m.memory_nav_projects_sections(),
        }
      : section === 'brain'
        ? {
            title: m.brain_title(),
            part: 'brain',
            tabs: brainTabs,
            current: activeBrainLink(page.url.pathname),
            navLabel: m.brain_nav_pages(),
          }
        : {
            title: section === 'questions' ? m.memory_tab_questions() : m.memory_tab_reminders(),
            part: section === 'questions' ? 'messages' : 'memory',
            tabs: [],
            current: null,
            navLabel: undefined,
          },
  )
  const currentDescription = $derived(
    section === 'projects'
      ? (MEMORY_TABS.find((t) => t.id === header.current)?.description() ?? null)
      : section === 'questions'
        ? m.memory_tab_questions_line()
        : section === 'reminders'
          ? m.memory_tab_reminders_line()
          : null,
  )

  // Memory shows a person's private text: while it is open, product analytics gets nothing read
  // off the page (no autocaptured element text, no session-replay snapshots) — posthog-client.ts.
  onMount(() => enterPrivateAnalyticsSurface())
</script>

<!-- Full-height app layout (What the brain knows fills the pane), so it is its own
     frame rather than PageFrame's padded column — still full width (P-3). -->
<div
  class="flex min-h-0 w-full flex-1 flex-col"
  data-page-frame
  data-testid="memory-page"
  data-section={section}
>
  <div class="w-full px-4 pt-6 sm:px-8 sm:pt-10">
    <PageHeader
      title={header.title}
      part={header.part}
      status={{ label: data.memory.active ? m.memory_status_active() : m.memory_status_inactive(), on: data.memory.active }}
      tabs={header.tabs}
      current={header.current}
      navLabel={header.navLabel}
      navTestId="memory-nav"
      tabTestId={(id) => `memory-tab-${id}`}
    >
      {#snippet info()}
        <p>{m.memory_info()}</p>
        <MemoryPrivacyNote />
      {/snippet}
    </PageHeader>
    {#if currentDescription}
      <p
        class="mt-3 max-w-[65ch] text-sm text-muted-foreground"
        data-testid="memory-tab-description"
      >
        {currentDescription}
      </p>
    {/if}
  </div>
  <div class="flex min-h-0 w-full flex-1 flex-col">
    {@render children()}
  </div>
</div>
