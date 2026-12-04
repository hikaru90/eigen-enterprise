<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the hrefs arrive
     from the website.activity tool (/m/website/apps/<workload>); the panel is
     a dumb view and never builds routes itself. */
  import type { ActivityKind, ActivityResult } from '../activity-tools'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Badge } from '$lib/components/ui/badge'
  import * as Card from '$lib/components/ui/card'
  import type { ErrorReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale } from '$lib/paraglide/runtime.js'

  /**
   * Recent activity on the Website module page (plan/phase-website-apps-ux.md
   * W5): a compact list of what happened — deploys, domains, secrets, keys,
   * apps, pages — as plain sentences from the website.activity read tool.
   */

  let {
    activity,
    error = null,
  }: {
    activity: ActivityResult | null
    /** The error report when the activity could not be loaded at all. */
    error?: ErrorReport | null
  } = $props()

  const kindLabel: Record<ActivityKind, () => string> = {
    deploy: () => m.website_activity_kind_deploy(),
    domain: () => m.website_domain(),
    secret: () => m.website_activity_kind_secret(),
    key: () => m.website_activity_kind_key(),
    app: () => m.website_activity_kind_app(),
    page: () => m.spotlight_kind_feature(),
    server: () => m.website_activity_kind_server(),
  }

  function relative(iso: string): string {
    const rtf = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' })
    const diffSec = Math.round((Date.parse(iso) - Date.now()) / 1000)
    const diffMin = Math.round(diffSec / 60)
    const diffHr = Math.round(diffMin / 60)
    const diffDay = Math.round(diffHr / 24)
    if (Math.abs(diffSec) < 60) return rtf.format(diffSec, 'second')
    if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute')
    if (Math.abs(diffHr) < 24) return rtf.format(diffHr, 'hour')
    return rtf.format(diffDay, 'day')
  }
</script>

<Card.Root data-testid="website-activity-panel">
  <Card.Header>
    <Card.Title>{m.website_activity_title()}</Card.Title>
    <Card.Description>{m.website_activity_description()}</Card.Description>
  </Card.Header>
  <Card.Content>
    {#if error}
      <ErrorNotice testid="activity-error" {...error} />
    {:else if !activity || activity.items.length === 0}
      <p class="text-sm text-muted-foreground" data-testid="activity-empty">
        {m.website_activity_empty()}
      </p>
    {:else}
      <ul class="divide-y divide-border">
        {#each activity.items as item, i (i)}
          <li
            class="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
            data-testid="activity-item"
          >
            <span
              class="w-20 shrink-0 pt-0.5 text-right text-xs tabular-nums text-muted-foreground"
              title={item.at}
            >
              {relative(item.at)}
            </span>
            <Badge variant="outline" class="shrink-0">{kindLabel[item.kind]()}</Badge>
            {#if item.href}
              <a href={item.href} class="min-w-0 text-sm underline-offset-2 hover:underline">
                {item.text}
              </a>
            {:else}
              <span class="min-w-0 text-sm">{item.text}</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </Card.Content>
  {#if activity && !activity.managed}
    <Card.Footer>
      <p class="text-xs text-muted-foreground" data-testid="activity-unmanaged">
        {m.website_activity_unmanaged()}
      </p>
    </Card.Footer>
  {/if}
</Card.Root>
