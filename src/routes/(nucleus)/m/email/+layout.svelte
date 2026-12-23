<script lang="ts">
  import type { LayoutData } from './$types'
  import type { Snippet } from 'svelte'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Send from '@lucide/svelte/icons/send'
  import Settings from '@lucide/svelte/icons/settings'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import PageTitle from '$lib/components/page/page-title.svelte'
  import SectionMenu from '$lib/components/page/section-menu.svelte'
  import SectionSidebar, { type SectionGroup } from '$lib/components/page/section-sidebar.svelte'
  import { STUDIO_ICONS } from '$lib/components/email/studio-icons'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { currentAreaTab } from '$lib/shell/area-nav'
  import {
    EMAIL_MODE_COOKIE,
    emailModeOfTab,
    emailModeTabs,
    emailStudioGroups,
    emailTabs,
    type EmailMode,
  } from './tabs'

  /**
   * The Email area is three places with their own title (owner 2026-12-23): the mailbox ("Email", no tabs: its folder
   * rail is the menu), the Email Studio (the second sidebar Settings has, folded into a drop-down on a narrow pane) and the Email settings. Buttons at the title row's
   * right end go between them.
   */
  let { data, children }: { data: LayoutData; children: Snippet } = $props()
  const allTabs = $derived(emailTabs(data.email))
  const current = $derived(currentAreaTab(allTabs, page.url.pathname))
  const mode = $derived(emailModeOfTab(current) ?? 'mailbox')
  const tabs = $derived(mode === 'settings' ? emailModeTabs(data.email, mode) : undefined)
  const studioHref = $derived(emailModeTabs(data.email, 'studio')[0].href)
  const TITLES: Record<EmailMode, () => string> = {
    mailbox: m.wish_area_email,
    studio: m.email_studio_title,
    settings: m.email_settings_title,
  }
  /** /m/email opens the last of the two next time (a UI convenience only). */
  const remember = (place: 'mailbox' | 'studio') => () => {
    document.cookie = `${EMAIL_MODE_COOKIE}=${place}; path=/; max-age=31536000; samesite=lax`
  }
  /** The Studio's sections, grouped, for its sidebar. */
  const groups = $derived<SectionGroup[]>(
    emailStudioGroups(data.email).map((g) => ({
      id: g.id,
      label: g.label,
      items: g.tabs.map((t) => ({ id: t.id, label: t.label, href: t.href, icon: STUDIO_ICONS[t.id] })),
    })),
  )
  const section = $derived(
    currentAreaTab(
      emailStudioGroups(data.email).flatMap((g) => g.tabs),
      page.url.pathname,
    ),
  )
  const nav = $derived({
    groups,
    current: section,
    label: m.email_studio_sections(),
    searchPlaceholder: m.email_studio_search(),
    testId: 'email-studio',
  })
  /** The visual builder has its own three columns: there the sidebar stays folded, so they keep the full width. */
  const folded = $derived(page.route.id === '/(nucleus)/m/email/marketing/emails/[id]')
  // The module pill is the activation, like every module page; the SES connection lives under Setup › Account.
  const status = $derived({
    label: data.email.active ? m.graph_timeline_project_status_active() : m.email_inbox_area_not_active(),
    on: data.email.active,
  })
</script>

{#snippet actions()}
  {#if mode !== 'mailbox'}
    <Button variant="outline" href={resolve('/m/email/inbox')} onclick={remember('mailbox')} data-testid="email-open-mailbox"
      ><ArrowLeft aria-hidden="true" />{m.email_studio_back()}</Button
    >
  {/if}
  {#if mode !== 'studio'}
    <Button variant="outline" href={resolve(studioHref)} onclick={remember('studio')} data-testid="email-open-studio"
      ><Send aria-hidden="true" />{m.email_studio_open()}</Button
    >
  {/if}
  {#if mode !== 'settings'}
    <Button
      variant="outline"
      size="icon"
      href={resolve('/m/email/mailboxes')}
      aria-label={m.email_settings_title()}
      title={m.email_settings_title()}
      data-testid="email-open-settings"><Settings aria-hidden="true" /></Button
    >
  {/if}
{/snippet}

{#if mode === 'studio'}
  <div class="flex w-full min-w-0 flex-1 flex-col" data-page-frame data-testid="email-area">
    <PageTitle
      title={TITLES[mode]()}
      part="email-studio"
      {status}
      {actions}
      class="border-b border-border px-4 sm:px-6"
      testid="page-header"
    />
    <div class="flex min-w-0 flex-1 flex-col {folded ? '' : '@3xl:flex-row'}">
      <div class="shrink-0 px-4 pt-4 sm:px-6 {folded ? '@3xl:max-w-72' : '@3xl:hidden'}">
        <SectionMenu {...nav} />
      </div>
      {#if !folded}
        <aside class="hidden w-60 shrink-0 border-r border-border px-3 pt-4 pb-8 @3xl:block">
          <div class="sticky top-4">
            <SectionSidebar {...nav} />
          </div>
        </aside>
      {/if}
      <!-- Its own container: the pages' @-breakpoints measure the room beside the sidebar, not the whole pane.
           No top padding: every page's first block brings its own margin. -->
      <div class="min-w-0 flex-1 overflow-x-clip px-4 pb-16 sm:px-6">
        <div class="@container min-w-0">
          {@render children()}
        </div>
      </div>
    </div>
  </div>
{:else}
  <PageFrame testid="email-area">
    <PageHeader
      title={TITLES[mode]()}
      part="email"
      {status}
      {tabs}
      {current}
      navLabel={m.email_inbox_area_nav()}
      navTestId="email-nav"
      tabTestId={(id) => `email-tab-${id}`}
      {actions}
    />
    {@render children()}
  </PageFrame>
{/if}
