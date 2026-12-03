<script lang="ts">
  import type { load } from './+page.server'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import { resolve } from '$app/paths'
  import HostAddresses from '$lib/components/domains/host-addresses.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import * as Alert from '$lib/components/ui/alert'
  import * as Card from '$lib/components/ui/card'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data }: PageProps<typeof load> = $props()

  /**
   * The company site (D-W1): one site, its address(es) with their status.
   * Domains are a global setting edited only in Settings › Domains
   * (plan/domains-one-claim.md); this page shows and links.
   */
</script>

<svelte:head
  ><title>{docTitle(m.website_site_title(), m.wish_area_website())}</title></svelte:head
>

<div class="min-w-0">
  <SectionHeader title={m.website_site_title()} description={m.website_site_description()} />

  <div class="mt-6 space-y-6">
    <Card.Root data-testid="site-address">
      <Card.Header>
        <Card.Title>{m.website_site_your_site()}</Card.Title>
        <Card.Description>{m.website_site_your_site_description()}</Card.Description>
      </Card.Header>
      <Card.Content class="space-y-2">
        {#if data.siteUrl}
          <a
            class="inline-flex items-center gap-1.5 text-base underline underline-offset-4"
            href={data.siteUrl}
            target="_blank"
            rel="external noopener noreferrer"
          >
            {data.siteUrl}
            <ExternalLink class="size-4 shrink-0" aria-hidden="true" />
          </a>
          {#if data.managed && !data.publicHost}
            <p class="text-muted-foreground text-xs">
              {m.website_site_no_own_domain()}
            </p>
          {/if}
        {:else if data.managed && data.publicHost}
          <p class="text-sm text-muted-foreground" data-testid="site-not-live">
            {m.website_site_not_live({ host: data.publicHost })}
          </p>
        {:else}
          <p class="text-sm text-muted-foreground">
            {m.website_site_no_public_address()}
          </p>
        {/if}
      </Card.Content>
    </Card.Root>

    <Card.Root data-testid="site-domain">
      <Card.Header>
        <Card.Title>{m.website_domain()}</Card.Title>
        <Card.Description>
          {m.website_site_domain_description()}
        </Card.Description>
      </Card.Header>
      <Card.Content class="space-y-3">
        {#if !data.managed}
          <Alert.Root data-testid="site-unmanaged">
            <Alert.Title>{m.website_site_unmanaged_title()}</Alert.Title>
            <Alert.Description>
              {m.website_site_unmanaged_body()}
              <a class="underline" href={resolve('/m/website/settings')}
                >{m.website_site_view_connection_details()}</a
              >.
            </Alert.Description>
          </Alert.Root>
        {:else}
          <HostAddresses
            addresses={data.addresses}
            error={data.addressesError}
            empty={m.website_site_addresses_empty()}
          />
        {/if}
      </Card.Content>
    </Card.Root>
  </div>
</div>
