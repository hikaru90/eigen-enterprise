<script lang="ts">
  import type { ImportedModule } from '../../../../lib/core-modules/company-modules/store-types'
  import type { OwnModule, Sharing } from './modules-data.server'
  import { applyAction, enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Field, FieldDescription, FieldLabel } from '$lib/components/ui/field'
  import { Input } from '$lib/components/ui/input'
  import * as Item from '$lib/components/ui/item'
  import { Heading, Text } from '$lib/components/ui/typography'
  import type { ErrorReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { MODULE_FILE_ENDINGS, moduleFileProblem } from './module-file'

  /**
   * The one way into the store: a module file, or a module that is already on this server; then the name
   * shown as its publisher, the company's one-time OK that the code becomes public, and Send. A file is
   * checked here before it is sent, and unpacked on the server without running anything.
   */
  let {
    built,
    sharing,
    isOwner,
  }: {
    /** Modules made on this server (not the ones installed from the store). */
    built: readonly OwnModule[]
    sharing: Sharing
    isOwner: boolean
  } = $props()

  type Picked = { id: string; name: string; description: string | null; version: string | null }

  let open = $state(false)
  let picked = $state.raw<Picked | null>(null)
  let publisher = $state('')
  let busy = $state<'file' | 'sharing' | 'send' | null>(null)
  let failure = $state.raw<{ error: string; agent: ErrorReport['agent'] | null; attempted: string } | null>(null)
  let dragging = $state(false)
  let fileForm = $state<HTMLFormElement | null>(null)
  let fileInput = $state<HTMLInputElement | null>(null)

  export function start(): void {
    picked = null
    publisher = ''
    failure = null
    open = true
  }

  const FILE_PROBLEM = {
    ending: m.settings_modules_add_file_ending,
    empty: m.settings_modules_add_file_empty,
    size: m.settings_modules_add_file_size,
  }

  function fileChosen() {
    const file = fileInput?.files?.[0]
    if (!file || busy) return
    const problem = moduleFileProblem(file)
    if (problem) {
      failure = { error: FILE_PROBLEM[problem](), agent: null, attempted: m.settings_modules_add_file_attempted() }
      fileInput!.value = ''
    } else fileForm?.requestSubmit()
  }

  function dropped(e: DragEvent) {
    e.preventDefault()
    dragging = false
    if (!fileInput || !e.dataTransfer?.files.length || busy) return
    fileInput.files = e.dataTransfer.files
    fileChosen()
  }

  /** Runs one step of the dialog: its result stays here, whatever it is. */
  const step =
    (what: NonNullable<typeof busy>, attempted: string, done: (data: Record<string, unknown>, reload: () => Promise<void>) => Promise<void> | void) =>
    () => {
      busy = what
      failure = null
      return async ({ result, update }: { result: import('@sveltejs/kit').ActionResult; update: (o?: { reset?: boolean }) => Promise<void> }) => {
        if (result.type === 'success') await done(result.data ?? {}, () => update({ reset: false }))
        else if (result.type === 'failure') failure = { ...(result.data as unknown as ErrorReport), attempted }
        else await applyAction(result)
        busy = null
      }
    }
</script>

<Dialog.Root bind:open>
  <Dialog.Content data-testid="add-module-dialog">
    <Dialog.Header>
      <Dialog.Title>{m.settings_modules_add_title()}</Dialog.Title>
      <Dialog.Description>{m.settings_modules_add_help()}</Dialog.Description>
    </Dialog.Header>

    {#if !picked}
      <form
        method="post"
        action="?view=store&/importFile"
        enctype="multipart/form-data"
        bind:this={fileForm}
        use:enhance={step('file', m.settings_modules_add_file_attempted(), async (data, reload) => {
          const { id, name, description, version } = data.result as ImportedModule
          picked = { id, name, description, version }
          await reload()
        })}
      >
        <div
          role="group"
          aria-label={m.settings_modules_add_file_label()}
          class="flex min-h-40 flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-4 text-center {dragging
            ? 'border-ring bg-muted'
            : 'border-border'}"
          ondragover={(e) => {
            e.preventDefault()
            dragging = true
          }}
          ondragleave={() => (dragging = false)}
          ondrop={dropped}
          data-testid="add-module-drop"
        >
          <div class="flex flex-col items-center gap-1">
            <Text as="p">{busy === 'file' ? m.settings_modules_add_checking() : m.settings_modules_add_drop()}</Text>
            <Text as="p" size="small" tone="muted">{m.settings_modules_add_drop_help()}</Text>
          </div>
          <input
            bind:this={fileInput}
            type="file"
            name="file"
            accept={MODULE_FILE_ENDINGS.join(',')}
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
            onchange={fileChosen}
            data-testid="add-module-file"
          />
          <Button type="button" variant="outline" disabled={busy !== null} onclick={() => fileInput?.click()}
            >{m.settings_modules_add_choose_file()}</Button
          >
        </div>
      </form>
      {#if built.length > 0}
        <div class="flex flex-col gap-2" data-testid="add-module-built">
          <Heading level={3}>{m.settings_modules_add_or_built()}</Heading>
          <ul class="flex flex-col gap-2">
            {#each built as mod (mod.id)}
              <li>
                <Item.Root variant="outline">
                  {#snippet child({ props })}
                    <button
                      {...props}
                      type="button"
                      disabled={busy !== null}
                      onclick={() => {
                        failure = null
                        picked = { id: mod.id, name: mod.name, description: null, version: null }
                      }}
                      data-testid={`add-module-pick-${mod.id}`}
                    >
                      <Item.Content><Item.Title>{mod.name}</Item.Title></Item.Content>
                    </button>
                  {/snippet}
                </Item.Root>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    {:else}
      <Item.Root variant="muted" data-testid="add-module-picked">
        <Item.Content>
          <Item.Title>{picked.name}</Item.Title>
          {#if picked.description}<Item.Description>{picked.description}</Item.Description>{/if}
          {#if picked.version}
            <Text size="small" tone="muted">{m.settings_modules_store_version({ version: picked.version })}</Text>
          {/if}
        </Item.Content>
        <Item.Actions>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy !== null}
            onclick={() => {
              picked = null
              failure = null
            }}>{m.settings_modules_add_change()}</Button
          >
        </Item.Actions>
      </Item.Root>

      <div class="flex flex-col gap-2" data-testid="add-module-public">
        <Heading level={3}>{m.settings_modules_add_public_title()}</Heading>
        <Text as="p">{m.settings_modules_add_public()}</Text>
        {#if sharing}
          <Text as="p" size="small" tone="muted" data-testid="add-module-agreed">{m.settings_modules_add_agreed()}</Text>
        {:else if isOwner}
          <form
            method="post"
            action="?view=store&/acceptSharing"
            class="flex flex-wrap items-center justify-between gap-2"
            use:enhance={step('sharing', m.settings_company_modules_sharing_attempted(), (_data, reload) => reload())}
          >
            <Text as="p" size="small" tone="muted" class="min-w-0 flex-1 basis-48">{m.settings_modules_add_agree_once()}</Text>
            <Button type="submit" variant="outline" disabled={busy !== null} data-testid="add-module-agree"
              >{m.settings_modules_add_agree()}</Button
            >
          </form>
        {:else}
          <Text as="p" size="small" tone="destructive" data-testid="add-module-owner-agrees">{m.settings_modules_add_agree_owner()}</Text>
        {/if}
      </div>

      <form
        method="post"
        action="?view=store&/storeAdd"
        class="flex flex-col gap-4"
        use:enhance={step('send', m.settings_modules_add_send_attempted({ id: picked.id }), async (_data, reload) => {
          await reload()
          open = false
        })}
      >
        <input type="hidden" name="id" value={picked.id} />
        <Field>
          <FieldLabel for="add-module-publisher">{m.settings_modules_add_publisher()}</FieldLabel>
          <Input
            id="add-module-publisher"
            name="publisher"
            bind:value={publisher}
            maxlength={80}
            autocomplete="off"
            required
            data-testid="add-module-publisher"
          />
          <FieldDescription>{m.settings_modules_add_publisher_help()}</FieldDescription>
        </Field>
        <Dialog.Footer>
          <Button type="button" variant="outline" onclick={() => (open = false)}>{m.settings_modules_cancel()}</Button>
          <Button type="submit" disabled={busy !== null || !sharing || publisher.trim() === ''} data-testid="add-module-send"
            >{busy === 'send' ? m.settings_modules_add_sending() : m.settings_modules_add_send()}</Button
          >
        </Dialog.Footer>
      </form>
    {/if}
    {#if failure}
      <ErrorNotice error={failure.error} agent={failure.agent} attempted={failure.attempted} testid="add-module-error" />
    {/if}
  </Dialog.Content>
</Dialog.Root>
