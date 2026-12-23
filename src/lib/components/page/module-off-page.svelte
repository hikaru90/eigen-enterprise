<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { SubmitFunction } from '@sveltejs/kit'
  import Power from '@lucide/svelte/icons/power'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import * as Card from '$lib/components/ui/card'
  import { Button } from '$lib/components/ui/button'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import type { PluginOff } from '$lib/plugins/routes'
  import { ownerModuleBlurb } from '$lib/shell/module-copy'
  import { iconFor } from '$lib/shell/module-icon'
  import { markOf } from '$lib/shell/module-tone'
  import { docTitle } from '$lib/shell/title'
  import PageFrame from './page-frame.svelte'
  import PageHeader from './page-header.svelte'

  /**
   * A switched-off module, opened from the sidebar (owner, 2026-12-20): inside the shell, at
   * the module's own URL. The title slot as on every area page — the module's mark in grey,
   * its name, "Not active" — then one card: the mark, that it is switched off, what it does
   * (its owner-facing blurb), and that nothing is lost.
   *
   * Owner and admins switch it on right here — the same registry action Settings › Modules
   * sends (`kernel.module_activate` through its `?/activate` form action) — and the page loads
   * again as the module, with its sidebar entry and feeds (a switch takes effect on a full
   * load). Settings › Modules opens with the module's row highlighted. Members read that an
   * admin can switch it on. Nothing of the module itself loads here (the plugin gate and
   * $lib/server/plugins/page-guard).
   */
  let { off }: { off: PluginOff } = $props()

  const Icon = $derived(iconFor(off.id))
  const blurb = $derived(ownerModuleBlurb(off.id, ''))

  let switching = $state(false)
  let failure = $state<ShownError | null>(null)

  const switchOn: SubmitFunction = () => {
    switching = true
    failure = null
    return async ({ result }) => {
      if (result.type === 'success') {
        // A full load: the gate, the sidebar and the shell's live feeds read the switch then.
        window.location.reload()
        return
      }
      switching = false
      if (result.type === 'failure') {
        failure = shownErrorOf(result.data) ?? { error: m.ui_error_something_wrong(), agent: null }
      } else if (result.type === 'error') {
        failure = { error: result.error?.message ?? m.ui_error_something_wrong(), agent: null }
      } else {
        failure = { error: m.ui_error_something_wrong(), agent: null }
      }
    }
  }
</script>

<svelte:head>
  <title>{docTitle(off.name)}</title>
</svelte:head>

<PageFrame testid="module-off">
  <PageHeader title={off.name} part={off.id} muted status={{ label: m.module_off_status(), on: false }} />
  <Card.Root class="mt-2 max-w-[35rem] gap-0 rounded-xl p-6 text-sm/relaxed" data-testid="plugin-off" data-plugin={off.id}>
    <span class="mark mark-{markOf(off.id)} flex size-12 items-center justify-center rounded-xl" aria-hidden="true">
      <Icon class="size-5" strokeWidth={1.75} />
    </span>
    <Heading level={2} class="mt-4">{m.module_off_heading({ name: off.name })}</Heading>
    {#if blurb}
      <p class="mt-1.5" data-testid="plugin-off-blurb">{blurb}</p>
    {/if}
    <p class="mt-2 text-muted-foreground">{m.module_off_kept({ name: off.name })}</p>
    {#if off.canManage}
      <form
        method="POST"
        action="{resolve('/settings/modules')}?/activate"
        use:enhance={switchOn}
        class="mt-5 flex flex-wrap items-center gap-2"
      >
        <input type="hidden" name="module_id" value={off.id} />
        <Button type="submit" disabled={switching} data-testid="plugin-off-switch-on">
          <Power aria-hidden="true" />{switching ? m.module_off_switching() : m.module_off_switch_on({ name: off.name })}
        </Button>
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() plus the module's row anchor -->
        <Button href="{resolve('/settings/modules')}#plugin-{off.id}" variant="outline" data-testid="plugin-off-switch"
          >{m.module_off_open_settings()}</Button
        >
      </form>
      {#if failure}
        <ErrorNotice
          class="mt-3"
          error={failure.error}
          agent={failure.agent}
          attempted={m.settings_modules_switch_attempted({ id: off.id })}
        />
      {/if}
    {:else}
      <p class="mt-4 text-muted-foreground" data-testid="plugin-off-ask">{m.module_off_ask_admin({ name: off.name })}</p>
    {/if}
  </Card.Root>
</PageFrame>
