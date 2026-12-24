<script lang="ts">
  import type { StoreDetail, StoreGrant } from '../../../../lib/core-modules/company-modules/store-types'
  import { tick } from 'svelte'
  import { applyAction, enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { Heading, Text } from '$lib/components/ui/typography'
  import type { ErrorReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The one way a module from the store gets onto this server: what it adds and what it may do, in plain
   * words (new rights first and marked on an update), then the admin's click. `ask()` opens it and reads
   * those rights; without them there is nothing to click.
   */
  let {
    names,
    oninstalled,
  }: {
    /** The names people see, by module id, for the rights that reach into another module. */
    names: Readonly<Record<string, string>>
    /** It is on this server now: the page shows it under Installed. */
    oninstalled: (id: string) => Promise<void> | void
  } = $props()

  type Asked = { id: string; name: string; update: string | null }

  let open = $state(false)
  let asked = $state<Asked | null>(null)
  let detail = $state.raw<StoreDetail | null>(null)
  let failure = $state.raw<ErrorReport | null>(null)
  let installing = $state(false)
  let detailForm = $state<HTMLFormElement | null>(null)

  export async function ask(entry: { id: string; name: string; version: string; update: boolean }): Promise<void> {
    asked = { id: entry.id, name: entry.name, update: entry.update ? entry.version : null }
    detail = null
    failure = null
    open = true
    await tick()
    detailForm?.requestSubmit()
  }

  const added = $derived(detail?.grants.filter((g) => g.added) ?? [])
  const kept = $derived(detail?.grants.filter((g) => !g.added) ?? [])

  /** `email.send_mail` → the module's name and the words after it; nothing is looked up or guessed. */
  function reach(value: string): { area: string; what: string } {
    const dot = value.indexOf('.')
    const id = value.slice(0, dot)
    return { area: names[id] ?? id, what: value.slice(dot + 1).replaceAll(/[._]/g, ' ') }
  }

  function sentence({ kind, value }: StoreGrant): string {
    switch (kind) {
      case 'tool':
        return m.settings_modules_grants_tool(reach(value))
      case 'event':
        return m.settings_modules_grants_event(reach(value))
      case 'network':
        // 443 is what every https address uses; another port is worth saying.
        return m.settings_modules_grants_network({ host: value.replace(/:443$/, '') })
      case 'secret':
        return m.settings_modules_grants_secret({ name: value })
      case 'capability':
        return m.settings_modules_grants_capability({ name: value })
      case 'audience':
        return m.settings_modules_grants_audience({ name: value.replaceAll('_', ' ') })
      case 'background':
        return m.settings_modules_grants_background()
    }
  }
</script>

{#snippet grantLine(grant: StoreGrant, marked: boolean)}
  <li class="flex items-center gap-2" data-testid="store-grant" data-kind={grant.kind} data-new={marked || undefined}>
    <Text as="p" class="min-w-0 flex-1 wrap-break-word">{sentence(grant)}</Text>
    {#if marked}<Badge variant="secondary">{m.settings_modules_grants_new()}</Badge>{/if}
  </li>
{/snippet}

<form
  method="post"
  action="?view=store&/storeDetail"
  class="hidden"
  bind:this={detailForm}
  use:enhance={() => {
    const id = asked?.id
    return async ({ result }) => {
      // Closed, or another module was opened meanwhile: this answer is not for what is on screen.
      if (!open || asked?.id !== id) return
      if (result.type === 'success') detail = (result.data as { result: StoreDetail }).result
      else if (result.type === 'failure') failure = result.data as unknown as ErrorReport
      else await applyAction(result)
    }
  }}
>
  <input type="hidden" name="id" value={asked?.id ?? ''} />
</form>

<Dialog.Root bind:open>
  <Dialog.Content data-testid="store-install-dialog">
    {#if asked}
      <Dialog.Header>
        <Dialog.Title>
          {asked.update === null
            ? m.settings_modules_grants_title({ name: asked.name })
            : m.settings_modules_grants_update_title({ name: asked.name, version: asked.update })}
        </Dialog.Title>
        <Dialog.Description>
          {#if detail}
            {m.settings_modules_store_by({ publisher: detail.entry.publisher })} · {m.settings_modules_store_version({ version: detail.entry.version })}
          {:else if !failure}
            {m.settings_modules_grants_loading()}
          {/if}
        </Dialog.Description>
      </Dialog.Header>

      <div class="flex min-h-56 flex-col gap-5">
        {#if detail}
          {#if detail.problem}
            <div class="flex flex-col gap-1" role="alert" data-testid="store-install-problem">
              <Heading level={3}>{m.settings_modules_grants_problem()}</Heading>
              <Text as="p" tone="destructive">{detail.problem}</Text>
            </div>
          {/if}
          {#if detail.provides.length > 0}
            <div class="flex flex-col gap-2" data-testid="store-provides">
              <Heading level={3}>{m.settings_modules_grants_provides()}</Heading>
              <ul class="flex flex-col gap-1.5">
                {#each detail.provides as tool (tool.name)}
                  <li class="flex items-center"><Text as="p" class="min-w-0 wrap-break-word">{tool.summary}</Text></li>
                {/each}
              </ul>
            </div>
          {/if}
          <div class="flex flex-col gap-2" data-testid="store-grants">
            <Heading level={3}>{m.settings_modules_grants_may()}</Heading>
            {#if detail.grants.length === 0}
              <Text as="p">{m.settings_modules_grants_none()}</Text>
            {:else}
              {#if asked.update !== null && added.length === 0}
                <Text as="p" tone="muted">{m.settings_modules_grants_nothing_new()}</Text>
              {/if}
              <ul class="flex flex-col gap-1.5">
                {#each added as grant (`${grant.kind}:${grant.value}`)}{@render grantLine(grant, asked.update !== null)}{/each}
                {#each kept as grant (`${grant.kind}:${grant.value}`)}{@render grantLine(grant, false)}{/each}
              </ul>
            {/if}
          </div>
          <Text as="p" size="small" tone="muted">{m.settings_modules_grants_sandbox()}</Text>
        {:else if !failure}
          <div class="flex flex-col gap-3" data-testid="store-install-loading">
            <Skeleton class="h-4 w-1/3" />
            <Skeleton class="h-4 w-full" />
            <Skeleton class="h-4 w-4/5" />
            <Skeleton class="h-4 w-2/3" />
          </div>
        {/if}
        {#if failure}
          <ErrorNotice
            error={failure.error}
            agent={failure.agent}
            attempted={detail
              ? m.settings_modules_install_attempted({ id: asked.id })
              : m.settings_modules_grants_attempted({ id: asked.id })}
          />
        {/if}
      </div>

      <Dialog.Footer>
        <Button type="button" variant="outline" onclick={() => (open = false)}>{m.settings_modules_cancel()}</Button>
        {#if !detail?.problem}
          <form
            method="post"
            action="?view=store&/storeInstall"
            use:enhance={() => {
              installing = true
              failure = null
              const id = asked!.id
              return async ({ result }) => {
                if (result.type === 'success') {
                  await oninstalled(id)
                  open = false
                } else if (result.type === 'failure') failure = result.data as unknown as ErrorReport
                else await applyAction(result)
                installing = false
              }
            }}
          >
            <input type="hidden" name="id" value={asked.id} />
            <input type="hidden" name="version" value={detail?.entry.version ?? ''} />
            <Button type="submit" disabled={!detail || installing} data-testid="store-install-confirm">
              {installing
                ? m.settings_modules_grants_installing()
                : asked.update === null
                  ? m.settings_modules_store_install()
                  : m.settings_modules_store_update()}
            </Button>
          </form>
        {/if}
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
