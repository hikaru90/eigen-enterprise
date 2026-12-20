<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- brain tab hrefs go through appHref(), which calls resolve() */
  import type { LayoutData } from './$types'
  import { onMount, type Snippet } from 'svelte'
  import { page } from '$app/state'
  import { enterPrivateAnalyticsSurface } from '$lib/analytics/posthog-client'
  import CompanyHeader from '$lib/components/page/company-header.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import {
    activeBrainLink,
    activeMemorySurfaceTab,
    brainLinks,
    MEMORY_TABS,
    memorySection,
  } from '$lib/memory/memory-surface-nav'
  import { m } from '$lib/paraglide/messages.js'
  import { appHref } from '$lib/shell/href'
  import MemoryPrivacyNote from './memory-privacy-note.svelte'

  let { data, children }: { data: LayoutData; children: Snippet } = $props()

  /**
   * One frame, four kinds of page under /m/memory (memory-surface-nav.ts, wish b3333130):
   * the Projects area (Tasks · Projects tabs), the company brain's own pages (a Company tab,
   * owner 2026-12-04: the Company header with "Company brain" current, its sub-pages as tabs
   * below it — like Brand), and the questions and reminders pages (their own title, no tabs:
   * questions belong to Messages now).
   */
  const section = $derived(memorySection(page.url.pathname))
  const projectTabs = MEMORY_TABS.map((t) => ({ id: t.id, label: t.label(), href: t.href }))
  const brainTabs = $derived(
    data.shell
      ? brainLinks(data.shell.capabilities).map((l) => ({
          id: l.id,
          label: l.label(),
          href: l.href,
        }))
      : [],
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
  <!-- The header's own 64px row places the title (the one title slot): no padding above it. -->
  <div class="w-full px-4 sm:px-6">
    {#if section === 'brain'}
      <CompanyHeader
        capabilities={data.shell?.capabilities ?? null}
        current="brain"
        status={{
          label: data.memory.active ? m.memory_status_active() : m.memory_status_inactive(),
          on: data.memory.active,
        }}
      >
        {#snippet info()}
          <p>{m.memory_info()}</p>
          <MemoryPrivacyNote />
        {/snippet}
      </CompanyHeader>
      {#if brainTabs.length > 0}
        <nav
          class="mt-5 flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-full bg-muted p-1"
          aria-label={m.brain_nav_pages()}
          data-testid="memory-nav"
        >
          {#each brainTabs as tab (tab.id)}
            <a
              href={appHref(tab.href)}
              aria-current={header.current === tab.id ? 'page' : undefined}
              data-testid="memory-tab-{tab.id}"
              class="shrink-0 rounded-full px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring {header.current ===
              tab.id
                ? 'bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
                : 'text-muted-foreground hover:text-foreground'}">{tab.label}</a
            >
          {/each}
        </nav>
      {/if}
    {:else}
      <PageHeader
        title={header.title}
        part={header.part}
        status={{
          label: data.memory.active ? m.memory_status_active() : m.memory_status_inactive(),
          on: data.memory.active,
        }}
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
    {/if}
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
