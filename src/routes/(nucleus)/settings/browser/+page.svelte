<script lang="ts">
  import type { PageProps } from './$types'
  import AppWindow from '@lucide/svelte/icons/app-window'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import * as Empty from '$lib/components/ui/empty'
  import * as Item from '$lib/components/ui/item'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /** Settings → Co-workers' browser: where each co-worker is signed in, and signing it out. */
  let { data, form }: PageProps = $props()
  const error = $derived(shownErrorOf(form))
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
</script>

<svelte:head>
  <title>{docTitle(m.browser_settings_title(), m.settings_title())}</title>
</svelte:head>

<div class="flex min-w-0 flex-col gap-6" data-testid="browser-settings">
  <SettingsHeader title={m.browser_settings_title()} description={m.browser_settings_lead()} testid="browser-settings-header" />
  {#if error}<ErrorNotice error={error.error} agent={error.agent} testid="browser-settings-error" />{/if}

  {#if data.browsers === null || data.browsers.length === 0}
    <Empty.Root data-testid="browser-settings-empty">
      <Empty.Header>
        <Empty.Media variant="icon"><AppWindow /></Empty.Media>
        <Empty.Title>{data.browsers === null ? m.browser_unavailable() : m.browser_settings_empty_title()}</Empty.Title>
        {#if data.browsers !== null}<Empty.Description>{m.browser_settings_empty_body()}</Empty.Description>{/if}
      </Empty.Header>
    </Empty.Root>
  {:else}
    {#each data.browsers as browser (browser.coworker_id)}
      <section class="flex min-w-0 flex-col gap-3" data-testid="browser-settings-coworker">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <Heading level={2}>
            {browser.name}
            {#if browser.controlled_by}<Badge variant="secondary">{m.browser_settings_controlled()}</Badge>
            {:else if browser.running}<Badge variant="secondary">{m.browser_settings_open()}</Badge>{/if}
          </Heading>
          <div class="flex items-center gap-2">
            <Button variant="outline" href="/browser/{browser.coworker_id}">{m.browser_settings_view()}</Button>
            {#if browser.sites.length > 0}
              <form method="POST" action="?/signOut" use:enhance class="flex items-center">
                <input type="hidden" name="coworker_id" value={browser.coworker_id} />
                <Button type="submit" variant="outline" data-testid="browser-sign-out-all">{m.browser_settings_sign_out_all()}</Button>
              </form>
            {/if}
          </div>
        </div>
        {#if browser.sign_in_request}
          <Text as="p" tone="muted">{m.browser_settings_waiting({ site: new URL(browser.sign_in_request.url).host })}</Text>
        {/if}
        {#if browser.sites.length === 0}
          <Text as="p" tone="muted">{m.browser_settings_none()}</Text>
        {:else}
          <Item.Group>
            {#each browser.sites as site (site.host)}
              <Item.Root variant="outline" data-testid="browser-site">
                <Item.Content>
                  <Item.Title>{site.host}</Item.Title>
                  <Item.Description>{m.browser_settings_since({ when: when(site.signed_in_at) })}</Item.Description>
                </Item.Content>
                <Item.Actions>
                  <form method="POST" action="?/signOut" use:enhance class="flex items-center">
                    <input type="hidden" name="coworker_id" value={browser.coworker_id} />
                    <input type="hidden" name="site" value={site.host} />
                    <Button type="submit" variant="outline" aria-label={m.browser_settings_sign_out_of({ site: site.host })} data-testid="browser-sign-out">{m.browser_settings_sign_out()}</Button>
                  </form>
                </Item.Actions>
              </Item.Root>
            {/each}
          </Item.Group>
        {/if}
      </section>
    {/each}
  {/if}
</div>
