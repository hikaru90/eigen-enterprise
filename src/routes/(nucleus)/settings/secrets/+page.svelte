<script lang="ts">
  import type { PageProps } from './$types'
  import Check from '@lucide/svelte/icons/check'
  import Copy from '@lucide/svelte/icons/copy'
  import KeySquare from '@lucide/svelte/icons/key-square'
  import Plus from '@lucide/svelte/icons/plus'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import * as Empty from '$lib/components/ui/empty'
  import { Field, FieldLabel } from '$lib/components/ui/field'
  import { Input } from '$lib/components/ui/input'
  import * as Item from '$lib/components/ui/item'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { KeptSecret } from '$lib/kernel/secret-tools'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale } from '$lib/paraglide/runtime'
  import { secretKindName } from '$lib/secrets/kind-names'
  import { docTitle } from '$lib/shell/title'

  /** Settings → Passwords and keys: what is kept for you, adding one and deleting one. Never a value. */
  let { data, form }: PageProps = $props()

  const error = $derived(shownErrorOf(form))
  const nameOf = (s: KeptSecret) => s.label ?? secretKindName(s.kind)
  const when = (iso: string) => new Date(iso).toLocaleDateString(getLocale(), { dateStyle: 'medium' })
  const about = (s: KeptSecret) =>
    [
      ...(s.label ? [secretKindName(s.kind)] : []),
      s.lastUsedAt ? m.settings_secrets_used({ when: when(s.lastUsedAt) }) : m.settings_secrets_kept({ when: when(s.createdAt) }),
    ].join(' · ')

  let adding = $state(false)
  let saving = $state(false)
  // Bound, so a save that failed keeps what was typed.
  let label = $state('')
  let secret = $state('')

  let deleting = $state(false)
  let toDelete = $state.raw<KeptSecret | null>(null)
  let copied = $state<string | null>(null)

  function askDelete(entry: KeptSecret) {
    toDelete = entry
    deleting = true
  }

  async function copy(ref: string) {
    await navigator.clipboard.writeText(ref)
    copied = ref
    setTimeout(() => {
      if (copied === ref) copied = null
    }, 2000)
  }
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_secrets(), m.settings_title())}</title>
</svelte:head>

<div class="flex min-w-0 flex-col gap-6" data-testid="secrets-settings">
  <SettingsHeader title={m.settings_section_secrets()} description={m.settings_secrets_lead()} testid="secrets-settings-header" />
  {#if error && !adding}<ErrorNotice error={error.error} agent={error.agent} testid="secrets-error" />{/if}

  <div class="flex items-center">
    <Button onclick={() => (adding = true)} data-testid="secret-add"><Plus />{m.settings_secrets_add()}</Button>
  </div>

  {#if data.secrets.length === 0}
    <Empty.Root data-testid="secrets-empty">
      <Empty.Header>
        <Empty.Media variant="icon"><KeySquare /></Empty.Media>
        <Empty.Title>{m.settings_secrets_empty_title()}</Empty.Title>
        <Empty.Description>{m.settings_secrets_empty_body()}</Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {:else}
    <Item.Group>
      {#each data.secrets as entry (entry.ref)}
        <Item.Root variant="outline" data-testid="secret-row">
          <Item.Content>
            <Item.Title>{nameOf(entry)}</Item.Title>
            <Item.Description>{about(entry)}</Item.Description>
          </Item.Content>
          <Item.Actions>
            <Button
              variant="outline"
              size="icon"
              title={copied === entry.ref ? m.settings_secrets_copied() : m.settings_secrets_copy()}
              aria-label="{copied === entry.ref ? m.settings_secrets_copied() : m.settings_secrets_copy()}: {nameOf(entry)}"
              onclick={() => copy(entry.ref)}
              data-testid="secret-copy"
            >
              {#if copied === entry.ref}<Check />{:else}<Copy />{/if}
            </Button>
            <Button
              variant="outline"
              size="icon"
              title={m.settings_secrets_delete()}
              aria-label="{m.settings_secrets_delete()}: {nameOf(entry)}"
              onclick={() => askDelete(entry)}
              data-testid="secret-delete"
            >
              <Trash2 />
            </Button>
          </Item.Actions>
        </Item.Root>
      {/each}
    </Item.Group>
  {/if}
</div>

<Dialog.Root bind:open={adding}>
  <Dialog.Content data-testid="secret-add-dialog">
    <Dialog.Header>
      <Dialog.Title>{m.settings_secrets_add_title()}</Dialog.Title>
    </Dialog.Header>
    <form
      method="POST"
      action="?/add"
      class="grid gap-4"
      use:enhance={() => {
        saving = true
        return async ({ result, update }) => {
          await update({ reset: false })
          saving = false
          if (result.type !== 'success') return
          label = ''
          secret = ''
          adding = false
        }
      }}
    >
      {#if error}<ErrorNotice error={error.error} agent={error.agent} testid="secret-add-error" />{/if}
      <Field>
        <FieldLabel for="secret-label">{m.settings_secrets_label()}</FieldLabel>
        <Input id="secret-label" name="label" bind:value={label} required maxlength={80} autocomplete="off" placeholder={m.settings_secrets_label_placeholder()} />
      </Field>
      <Field>
        <FieldLabel for="secret-value">{m.settings_secrets_value()}</FieldLabel>
        <Input id="secret-value" name="secret" type="password" bind:value={secret} required autocomplete="new-password" />
      </Field>
      <Dialog.Footer>
        <Button variant="ghost" onclick={() => (adding = false)}>{m.settings_secrets_cancel()}</Button>
        <Button type="submit" disabled={saving} data-testid="secret-save">{saving ? m.settings_secrets_saving() : m.settings_secrets_save()}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={deleting}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.settings_secrets_delete_title({ name: toDelete ? nameOf(toDelete) : '' })}</AlertDialog.Title>
      <AlertDialog.Description>{m.settings_secrets_delete_body()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.settings_secrets_cancel()}</AlertDialog.Cancel>
      <form
        method="POST"
        action="?/remove"
        use:enhance={() => {
          // The answer (gone, or why not) is on the page, so the question closes first.
          deleting = false
        }}
      >
        <input type="hidden" name="ref" value={toDelete?.ref ?? ''} />
        <Button type="submit" variant="destructive" data-testid="secret-delete-confirm">{m.settings_secrets_delete()}</Button>
      </form>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
