<script lang="ts">
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import type { LayoutData } from './$types'
  import type { Snippet } from 'svelte'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Send from '@lucide/svelte/icons/send'
  import Settings from '@lucide/svelte/icons/settings'
  import type { AreaTab } from '$lib/shell/area-nav'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { currentAreaTab } from '$lib/shell/area-nav'
  import {
    EMAIL_MODE_COOKIE,
    EMAIL_SETUP_TABS,
    emailMarketingTabs,
    emailModeOfTab,
    emailModeTabs,
    emailTabs,
    type EmailMode,
  } from './tabs'

  /**
   * The Email area is three places with their own title (owner 2026-12-23): the mailbox ("Email", no tabs: its folder
   * rail is the menu), the Email Studio (its tabs under the title) and the Email settings. Buttons at the title row's
   * right end go between them.
   */
  let { data, children }: { data: LayoutData; children: Snippet } = $props()
  const allTabs = $derived(emailTabs(data.email))
  const current = $derived(currentAreaTab(allTabs, page.url.pathname))
  const mode = $derived(emailModeOfTab(current) ?? 'mailbox')
  const tabs = $derived(mode === 'mailbox' ? undefined : emailModeTabs(data.email, mode))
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
  /** The second row of sections under Marketing mail or Setup, with its test id prefix. */
  const sections = $derived<{ tabs: readonly AreaTab[]; label: string; id: string } | null>(
    current === 'setup'
      ? { tabs: EMAIL_SETUP_TABS, label: m.email_inbox_area_setup_sections(), id: 'setup' }
      : current === 'marketing'
        ? {
            tabs: emailMarketingTabs(data.email),
            label: m.email_inbox_area_marketing_sections(),
            id: 'marketing',
          }
        : null,
  )
  const sectionCurrent = $derived(
    sections ? currentAreaTab(sections.tabs, page.url.pathname) : null,
  )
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

<PageFrame testid="email-area">
  <PageHeader
    title={TITLES[mode]()}
    part={mode === 'studio' ? 'email-studio' : 'email'}
    {status}
    {tabs}
    {current}
    navLabel={m.email_inbox_area_nav()}
    navTestId="email-nav"
    tabTestId={(id) => `email-tab-${id}`}
    {actions}
  />
  {#if sections}
    <PillTabs
      class="mt-4 mb-6"
      tabs={sections.tabs.map((tab) => ({ id: tab.id, label: tab.label, href: tab.href }))}
      current={sectionCurrent}
      label={sections.label}
      testId={`email-${sections.id}-nav`}
      tabTestId={(id) => `email-${sections.id}-tab-${id}`}
    />
  {/if}
  {@render children()}
</PageFrame>
