<script lang="ts">
  import type { PageProps } from './$types'
  import { onDestroy, onMount } from 'svelte'
  import { browser } from '$app/environment'
  import { goto, invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { markChatOpenPending, markHandoffPending } from '$lib/components/assistant/handoff'
  import DashboardSkeleton from '$lib/components/dashboard/dashboard-skeleton.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import FirstRunFrame from '$lib/components/first-run-frame.svelte'
  import MemberWelcome, { type MemberHandoff } from '$lib/components/member-welcome.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import WelcomeWizard from '$lib/components/welcome-wizard.svelte'
  import { dashboardCache, dashboardOnScreen } from '$lib/dashboard/dashboard-cache.svelte'
  import { dashboardReads } from '$lib/dashboard/dashboard-reads.svelte'
  import { saveSections } from '$lib/dashboard/save-sections'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import Dashboard from './dashboard.svelte'

  /**
   * `/`: the full-screen first run (welcome boot sequence, provider gate) until
   * it is done, then the company's dashboard (polish P-2). The chat moved into
   * the shell's assistant panel (P-1).
   */
  let { data }: PageProps = $props()

  // The dashboard's data: in the browser from the tab's dashboard cache (shown at once on a visit,
  // read again in the background, +page.ts); on the server from the first load's inline data.
  const dashboard = $derived(browser ? dashboardCache.value : data.dashboard)
  // Its own reads (the greeting line, the brain's tile), kept for the tab like the data itself.
  const reads = $derived(browser && data.user ? dashboardReads.of(data.user.id) : null)
  // While it is on screen, a reload of the page's data means "read it again now" (+page.ts).
  onMount(() => {
    dashboardOnScreen.current = true
  })
  onDestroy(() => {
    dashboardOnScreen.current = false
  })
  const retry = () => {
    if (data.user) void dashboardCache.refresh(data.user.id)
  }

  /**
   * Assisted onboarding: when the scripted first run ends, the orchestrator
   * AGENT takes over — its first turn is generated server-side from the
   * onboarding context (POST /api/chat, onboardingHandoff), not scripted here.
   * The wizard reloads page data right after this, the shell (and its
   * assistant panel) mounts, takes the mark and streams the greeting into the
   * opened panel. Explicit event from the wizard; no prop-watching.
   */
  function handleOnboardingComplete({ ai }: { ai: boolean }): void {
    // Without AI credit there is nobody to greet; the dashboard and the chat say how to switch AI on.
    if (!ai) return
    // Website already under way (e.g. opened earlier): the assistant simply continues it.
    if (!data.handoffAvailable) return
    // Assistant switched off (round 5): no panel takes the greeting, so none is marked.
    if (data.shell?.assistant !== true) return
    markHandoffPending()
  }

  /**
   * The member first-run's handoff (plan/member-first-run.md): into the
   * company brain's chat, opened on its seeded welcome — the page reloads its
   * data, the shell mounts and takes the mark. Without a provider (no brain to
   * talk to) or with the Assistant switched off (no panel), into Messages.
   */
  async function handleMemberHandoff(to: MemberHandoff): Promise<void> {
    if (to === 'brain' && data.shell?.assistant === true) {
      markChatOpenPending()
      await invalidateAll()
      return
    }
    await goto(resolve('/messages'))
  }
</script>

<svelte:head><title>{docTitle(data.dashboardShown ? m.dashboard_doc_title() : m.dashboard_doc_title_welcome())}</title></svelte:head>

{#if data.memberFirstRun}
  <!-- The member first-run: a person who joined, on their first arrival. -->
  <FirstRunFrame>
    <MemberWelcome
      firstName={data.memberFirstRun.firstName}
      companyName={data.memberFirstRun.companyName}
      inviterName={data.memberFirstRun.inviterName}
      team={data.memberFirstRun.team}
      onhandoff={handleMemberHandoff}
    />
  </FirstRunFrame>
{:else if data.showWelcome}
  <!-- The welcome wizard (its provider step is the hard gate) runs without the app shell.
       First open: the boot sequence leads; the provider step inside it stays a hard gate. -->
  <FirstRunFrame>
    <WelcomeWizard
      providerReady={!data.needsOnboarding}
      needsMail={data.needsMail}
      domainSetup={data.domainSetup}
      aiCredit={data.aiCredit}
      byokUiEnabled={data.byokUiEnabled}
      displayName={data.displayName}
      returnedFromProvider={data.returnedFromProvider}
      oncomplete={handleOnboardingComplete}
    />
  </FirstRunFrame>
{:else if data.dashboardShown && data.shell}
  {#if dashboard}
    {#if dashboardCache.error}
      <!-- A read in the background failed: the kept dashboard stays, and says so. -->
      <div class="px-4 pt-4 sm:px-6" data-testid="dashboard-refresh-error">
        <ErrorNotice error={m.dashboard_refresh_failed()} attempted="Refreshing the dashboard (GET /api/dashboard)">
          <Button variant="link" type="button" class="h-auto p-0 text-sm font-normal text-inherit underline underline-offset-2" onclick={retry}>{m.dashboard_try_again()}</Button>
        </ErrorNotice>
      </div>
    {/if}
    <Dashboard
      {dashboard}
      greetingName={data.greetingName}
      companyName={data.shell.companyName}
      capabilities={data.shell.capabilities}
      providerMissing={data.providerMissing}
      mailMissing={data.needsMail}
      saveSections={async (prefs) => {
        await saveSections(fetch, prefs)
        dashboardCache.keepSections(prefs)
      }}
      brainLive
      greetingLive
      {reads}
    />
  {:else if dashboardCache.error && !dashboardCache.loading}
    <PageFrame testid="dashboard-load-error">
      <ErrorNotice error={m.dashboard_load_failed()} attempted="Loading the dashboard (GET /api/dashboard)">
        <Button variant="link" type="button" class="h-auto p-0 text-sm font-normal text-inherit underline underline-offset-2" onclick={retry}>{m.dashboard_try_again()}</Button>
      </ErrorNotice>
    </PageFrame>
  {:else}
    <DashboardSkeleton />
  {/if}
{/if}
