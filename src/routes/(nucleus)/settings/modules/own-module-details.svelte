<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit'
  import type { OwnModule } from './modules-data.server'
  import { enhance } from '$app/forms'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Button } from '$lib/components/ui/button'
  import { Field, FieldDescription, FieldLabel } from '$lib/components/ui/field'
  import { Input } from '$lib/components/ui/input'
  import { Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * What only an added module has on its card (plan/phase-upgrades-u2.md §8): a version that waits for an
   * admin and what it may newly do, what it reached or was refused on the internet, the keys it asks for,
   * and its removal (code and data stay).
   */
  let { own, pending, sending }: { own: OwnModule; pending: boolean; sending: SubmitFunction } = $props()

  let removing = $state(false)
  const keyId = $props.id()

  /** One line of what a waiting version newly grants (D13); a new outside host reads as such. */
  const NETWORK_WIDEN = 'permissions.network: '
  /** The first start is not something the module may do: it gets its own sentence. */
  const FIRST_START = 'a first deploy'
  const firstStart = $derived(own.pendingDeploy?.widens?.includes(FIRST_START) ?? false)
  const widens = $derived((own.pendingDeploy?.widens ?? []).filter((line) => line !== FIRST_START))
  const widenText = (line: string) =>
    line.startsWith(NETWORK_WIDEN) ? m.settings_company_modules_widen_network({ host: line.slice(NETWORK_WIDEN.length) }) : line
</script>

<div class="mt-3 flex flex-col gap-3">
  {#if own.pendingDeploy}
    <div class="flex flex-col gap-2 rounded-md bg-muted/50 p-4" data-testid="company-module-pending">
      <form method="post" action="?/deploy" use:enhance={sending} class="flex flex-wrap items-center justify-between gap-2">
        <input type="hidden" name="id" value={own.id} />
        <input type="hidden" name="commit" value={own.pendingDeploy.commit} />
        <Text as="p" class="min-w-0 flex-1 basis-48"
          >{m.settings_company_modules_waiting_deploy({ commit: own.pendingDeploy.commit.slice(0, 12) })}</Text
        >
        <Button type="submit" disabled={pending} data-testid="company-module-deploy">{m.settings_company_modules_deploy()}</Button>
      </form>
      {#if firstStart}
        <Text as="p" size="small" data-testid="company-module-first-start">{m.settings_modules_first_start()}</Text>
      {/if}
      {#if widens.length > 0}
        <div class="flex flex-col gap-1" data-testid="company-module-widens">
          <Text as="p" size="small">{m.settings_company_modules_widens()}</Text>
          <ul class="list-disc pl-4">
            {#each widens as line (line)}<li class="type-small wrap-break-word">{widenText(line)}</li>{/each}
          </ul>
        </div>
      {/if}
    </div>
  {/if}

  {#if own.network.length > 0}
    <div class="flex flex-col gap-1" data-testid="company-module-network">
      <Text as="p" size="small" tone="muted" class="wrap-break-word"
        >{m.settings_company_modules_network({ hosts: own.network.join(', ') })}</Text
      >
      {#if own.reached && 'error' in own.reached}
        <Text as="p" size="small" tone="destructive" class="wrap-break-word"
          >{m.settings_company_modules_network_unreadable({ error: own.reached.error })}</Text
        >
      {:else if own.reached && own.reached.refused.length > 0}
        <Text as="p" size="small" tone="muted">{m.settings_company_modules_network_refused()}</Text>
        <ul class="flex flex-col gap-0.5" data-testid="company-module-refused">
          {#each own.reached.refused as r (r.at + r.host)}
            <li class="type-small text-muted-foreground wrap-break-word">
              {r.host}{r.port === null ? '' : `:${r.port}`} · {new Date(r.at).toLocaleString()}{r.reason ? ` · ${r.reason}` : ''}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  {#each own.secrets as name (name)}
    <form method="post" action="?/secretSet" use:enhance={sending} data-testid={`company-module-key-${name}`}>
      <input type="hidden" name="id" value={own.id} />
      <input type="hidden" name="name" value={name} />
      <Field>
        <FieldLabel for="{keyId}-{name}">{m.settings_modules_key_label({ name })}</FieldLabel>
        <div class="flex items-center gap-2">
          <Input id="{keyId}-{name}" name="secret" type="password" autocomplete="off" required class="min-w-0 flex-1" />
          <Button type="submit" variant="outline" disabled={pending}>{m.settings_modules_key_save()}</Button>
        </div>
        <FieldDescription>{m.settings_modules_key_help()}</FieldDescription>
      </Field>
    </form>
  {/each}

  <div class="flex flex-wrap items-center justify-between gap-2">
    {#if own.commit}<Text size="mono" tone="muted">{own.commit.slice(0, 12)}</Text>{/if}
    <div class="ml-auto flex items-center">
      <Button type="button" variant="ghost" disabled={pending} onclick={() => (removing = true)} data-testid="company-module-remove"
        >{m.settings_company_modules_remove_ellipsis()}</Button
      >
    </div>
  </div>
</div>

<AlertDialog.Root bind:open={removing}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.settings_modules_remove_title({ name: own.name })}</AlertDialog.Title>
      <AlertDialog.Description>{m.settings_modules_remove_kept()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.settings_modules_cancel()}</AlertDialog.Cancel>
      <form
        method="post"
        action="?/remove"
        use:enhance={(input) => {
          // The answer (gone, or why not) is on the page, so the question closes first.
          removing = false
          return sending(input)
        }}
      >
        <input type="hidden" name="id" value={own.id} />
        <Button type="submit" variant="destructive" data-testid="company-module-remove-confirm">{m.settings_company_modules_remove()}</Button>
      </form>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
