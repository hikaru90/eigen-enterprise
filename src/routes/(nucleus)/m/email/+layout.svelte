<script lang="ts">
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  /* eslint-disable svelte/no-navigation-without-resolve -- section hrefs go through appHref(), which calls resolve() */
  import type { LayoutData } from './$types'
  import type { Pathname } from '$app/types'
  import type { Snippet } from 'svelte'
  import type { AreaTab } from '$lib/shell/area-nav'
  import { page } from '$app/state'
  import MailKindsInfo from '$lib/components/email/mail-kinds-info.svelte'
  import { MAIL_KINDS, mailKindOfTab } from '$lib/components/email/mail-kinds'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { currentAreaTab } from '$lib/shell/area-nav'
  import { appHref } from '$lib/shell/href'
  import MailModeSwitch from '$lib/components/email/mail-mode-switch.svelte'
  import {
    EMAIL_MODE_COOKIE,
    EMAIL_SETUP_TABS,
    emailMarketingTabs,
    emailModeOfTab,
    emailModeTabs,
    emailTabs,
  } from './tabs'

  /**
   * The Email area: one header with status, the three kinds of mail first (personal, transactional, marketing —
   * Contribute d7080d17), each tab saying in one line what it holds, the rules behind one info button; Contacts;
   * setup sections behind the Setup tab.
   */
  let { data, children }: { data: LayoutData; children: Snippet } = $props()
  const allTabs = $derived(emailTabs(data.email))
  const current = $derived(currentAreaTab(allTabs, page.url.pathname))
  // Mailbox | Studio (wish round 12-10): the header shows the tabs of the mode the page belongs to; members who
  // can see no Studio page get no switch.
  const mode = $derived(emailModeOfTab(current) ?? 'mailbox')
  const studioTabs = $derived(emailModeTabs(data.email, 'studio'))
  const tabs = $derived(emailModeTabs(data.email, mode))
  const modeHrefs = $derived<{ mailbox: Pathname; studio: Pathname }>({ mailbox: '/m/email/inbox', studio: studioTabs[0]?.href ?? '/m/email/inbox' })
  const kind = $derived(mailKindOfTab(current))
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
  const description = $derived(
    kind
      ? MAIL_KINDS[kind].line
      : current === 'people'
        ? m.email_inbox_area_people_line()
        : m.email_inbox_area_setup_line(),
  )
</script>

{#snippet modeSwitch()}
  <MailModeSwitch {mode} hrefs={modeHrefs} cookie={EMAIL_MODE_COOKIE} />
{/snippet}

<PageFrame testid="email-area">
  <PageHeader
    title={m.wish_area_email()}
    part="email"
    {status}
    {tabs}
    {current}
    navLabel={m.email_inbox_area_nav()}
    navTestId="email-nav"
    tabTestId={(id) => `email-tab-${id}`}
    lead={studioTabs.length > 0 ? modeSwitch : undefined}
  >
    {#snippet actions()}
      <MailKindsInfo current={kind} />
    {/snippet}
    {#snippet info()}
      <p>{description}</p>
    {/snippet}
  </PageHeader>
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
