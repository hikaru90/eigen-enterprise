<script lang="ts">
  import type { PageProps } from './$types'
  import AppWindow from '@lucide/svelte/icons/app-window'
  import { untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import LivePicture from '$lib/components/coworker-browser/live-picture.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Empty from '$lib/components/ui/empty'
  import { Input } from '$lib/components/ui/input'
  import { Text } from '$lib/components/ui/typography'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /** A co-worker's browser, live: watch, take control to sign in, hand back (+page.server.ts). */
  let { data, form }: PageProps = $props()
  const name = $derived(data.browser.name)
  const request = $derived(data.browser.sign_in_request)
  const error = $derived(shownErrorOf(form))

  let live = $state(
    untrack(() => ({ state: data.browser.running ? ('open' as const) : ('closed' as const), controlledBy: data.browser.controlled_by }) as { state: 'open' | 'closed' | 'held'; controlledBy: string | null }),
  )
  let failed = $state<'input' | 'picture' | null>(null)
  let busy = $state(false)
  const controlling = $derived(live.state === 'open' && live.controlledBy === data.me)
  const host = (url: string) => new URL(url).host

  const submit = () => {
    busy = true
    failed = null
    return async ({ update }: { update: () => Promise<void> }) => {
      await update()
      busy = false
    }
  }
</script>

<svelte:head>
  <title>{docTitle(m.browser_title({ name }))}</title>
</svelte:head>

<PageFrame testid="coworker-browser">
  <PageHeader title={m.browser_title({ name })} />
  <div class="flex max-w-5xl flex-col gap-4" data-state={live.state} data-controlling={controlling}>
    {#if request && !controlling}
      <Text as="p" data-testid="browser-request">{m.browser_request({ name, site: host(request.url), reason: request.reason })}</Text>
    {/if}

    {#if controlling}
      <form method="POST" action="?/handBack" use:enhance={submit} class="flex flex-wrap items-center justify-between gap-3">
        <Text as="p" tone="muted" data-testid="browser-in-control">{m.browser_in_control({ name })}</Text>
        <Button type="submit" disabled={busy} data-testid="browser-hand-back">{m.browser_hand_back()}</Button>
      </form>
    {:else if live.state === 'held' || live.controlledBy !== null}
      <Text as="p" tone="muted" data-testid="browser-held">{m.browser_other_in_control()}</Text>
    {:else}
      <form method="POST" action="?/take" use:enhance={submit} class="flex flex-col gap-3">
        {#if live.state === 'open'}<Text as="p" tone="muted">{m.browser_watching({ name })}</Text>{/if}
        <div class="flex items-center gap-2">
          <Input name="url" type="text" inputmode="url" autocomplete="off" dictation={false} aria-label={m.browser_address()} placeholder={m.browser_address()} value={request?.url ?? ''} required={live.state === 'closed'} data-testid="browser-address" />
          <Button type="submit" disabled={busy} data-testid="browser-take">{m.browser_take_control()}</Button>
        </div>
      </form>
    {/if}

    {#if error}<ErrorNotice error={error.error} agent={error.agent} testid="browser-error" />{/if}
    {#if failed}
      <ErrorNotice error={failed === 'input' ? m.browser_input_failed() : m.browser_picture_failed()} attempted="The live view of a co-worker's browser" />
    {/if}

    <div class:hidden={live.state !== 'open'}>
      <LivePicture coworkerId={data.browser.coworker_id} {controlling} onstate={(s) => (live = s)} onfail={(what) => (failed = what)} />
    </div>
    {#if live.state === 'closed'}
      <Empty.Root data-testid="browser-closed">
        <Empty.Header>
          <Empty.Media variant="icon"><AppWindow /></Empty.Media>
          <Empty.Title>{m.browser_closed_title()}</Empty.Title>
          <Empty.Description>{m.browser_closed_body({ name })}</Empty.Description>
        </Empty.Header>
      </Empty.Root>
    {/if}
  </div>
</PageFrame>
