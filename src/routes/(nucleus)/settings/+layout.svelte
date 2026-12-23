<script lang="ts">
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import CompanyHeader from '$lib/components/page/company-header.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import * as Breadcrumb from '$lib/components/ui/breadcrumb'
  import SectionMenu from '$lib/components/page/section-menu.svelte'
  import SectionSidebar, { type SectionGroup } from '$lib/components/page/section-sidebar.svelte'
  import { SETTINGS_ICONS } from '$lib/components/settings/settings-icons'
  import { m } from '$lib/paraglide/messages.js'
  import { currentCompanySection } from '$lib/shell/company-nav'
  import {
    currentSettingsSection,
    groupedSettingsSections,
    SETTINGS_SECTIONS,
    settingsSections,
    type SettingsGroup,
  } from '$lib/shell/settings-nav'

  /**
   * Settings inside the shell (owner, 2026-12-20): the shell's sidebar stays
   * the main nav; under a breadcrumb the page has its own settings sidebar on
   * the left (SectionSidebar, only the sections this person may open — on a
   * narrow pane folded into a drop-down above the section, SectionMenu) and the section in one wide centred column.
   * Each section page opens with its own SettingsHeader (the page's h1).
   * The Company area (Contribute 0e10c045) keeps its pages here but has its
   * own header and tabs — the sidebar's Company entry (CompanyHeader, also
   * worn by the AI Co-workers and Brand pages). Pages outside those sections
   * render bare.
   */
  let { data, children } = $props()

  const current = $derived(currentSettingsSection(page.url.pathname))
  const section = $derived(SETTINGS_SECTIONS.find((s) => s.id === current) ?? null)
  const companyCurrent = $derived(currentCompanySection(page.url.pathname))

  const GROUP_LABEL: Record<SettingsGroup, () => string> = {
    you: () => m.settings_group_you(),
    company: () => m.settings_group_company(),
    server: () => m.settings_group_server(),
  }
  const groups = $derived<SectionGroup[]>(
    data.shell
      ? groupedSettingsSections(
          settingsSections(data.shell.capabilities, { hosted: data.shell.hosted ?? false }),
        ).map((g) => ({
          id: g.group,
          label: GROUP_LABEL[g.group](),
          items: g.sections.map((s) => ({ id: s.id, label: s.name, href: s.href, icon: SETTINGS_ICONS[s.id] })),
        }))
      : [],
  )
</script>

{#if companyCurrent}
  <PageFrame testid="company-frame">
    <CompanyHeader capabilities={data.shell?.capabilities ?? null} current={companyCurrent} />
    <div class="mt-8 min-w-0">
      {@render children()}
    </div>
  </PageFrame>
{:else if section}
  <div class="flex w-full min-w-0 flex-col" data-page-frame data-testid="settings-frame">
    <Breadcrumb.Root
      class="sticky top-0 z-10 flex h-13 shrink-0 items-center border-b border-border bg-background px-4 sm:px-6"
      data-testid="settings-breadcrumb"
    >
      <Breadcrumb.List class="min-w-0 flex-nowrap gap-2 text-sm text-muted-foreground">
        <Breadcrumb.Item>
          <Breadcrumb.Link href={resolve('/settings')}>{m.settings_title()}</Breadcrumb.Link>
        </Breadcrumb.Item>
        <Breadcrumb.Separator class="opacity-50">/</Breadcrumb.Separator>
        <Breadcrumb.Item>{GROUP_LABEL[section.group]()}</Breadcrumb.Item>
        <Breadcrumb.Separator class="opacity-50">/</Breadcrumb.Separator>
        <Breadcrumb.Item class="min-w-0">
          <Breadcrumb.Page class="truncate font-medium">{section.name}</Breadcrumb.Page>
        </Breadcrumb.Item>
      </Breadcrumb.List>
    </Breadcrumb.Root>
    <div class="flex min-w-0 flex-1 flex-col @3xl:flex-row">
      {#if data.shell}
        <div class="shrink-0 px-4 pt-4 sm:px-6 @3xl:hidden">
          <SectionMenu
            {groups}
            current={section.id}
            label={m.settings_sections()}
            searchPlaceholder={m.settings_search_placeholder()}
            testId="settings"
          />
        </div>
        <aside class="hidden w-60 shrink-0 border-r border-border px-3 pt-4 pb-8 @3xl:block">
          <div class="sticky top-17">
            <SectionSidebar
              {groups}
              current={section.id}
              label={m.settings_sections()}
              searchPlaceholder={m.settings_search_placeholder()}
              testId="settings"
            />
          </div>
        </aside>
      {/if}
      <div class="mx-auto w-full max-w-[66rem] min-w-0 px-4 pt-8 pb-24 sm:px-10 sm:pt-12">
        {@render children()}
      </div>
    </div>
  </div>
{:else}
  {@render children()}
{/if}
