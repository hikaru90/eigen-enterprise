<script lang="ts">
  import Check from '@lucide/svelte/icons/check'
  import Copy from '@lucide/svelte/icons/copy'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { m } from '$lib/paraglide/messages.js'
  import { onInstallChange, readInstallEnvironment, runNativeInstall } from './install'
  import { installGuide, type InstallGuide } from './install-prompt'

  /**
   * "Install app" (settings menu): the browser's own install dialog where the
   * browser offers one, otherwise the exact taps for this browser
   * (installGuide). A dismissed browser dialog falls back to the menu path, so
   * there is always a way forward on this screen.
   */

  let open = $state(false)
  let guide = $state<InstallGuide | null>(null)
  let installing = $state(false)
  /** A browser-side failure: the sentence and what the dialog was doing. */
  let error = $state<{ error: string; attempted: string } | null>(null)
  let copied = $state(false)

  const reason = (err: unknown) => (err instanceof Error ? err.message : String(err))

  function refresh(): void {
    try {
      guide = installGuide(readInstallEnvironment())
    } catch (err) {
      guide = null
      error = {
        error: reason(err),
        attempted: 'Reading how this browser installs the app (Install app)',
      }
    }
  }

  /** Opens the dialog with a fresh read of this browser. */
  export function show(): void {
    error = null
    copied = false
    refresh()
    open = true
  }

  function onOpenChange(next: boolean): void {
    open = next
  }

  async function install(): Promise<void> {
    installing = true
    error = null
    try {
      const outcome = await runNativeInstall()
      // Accepted: appinstalled follows and refreshes the guide. Dismissed: the
      // dialog is spent, so show the menu path instead.
      if (outcome === 'dismissed') refresh()
    } catch (err) {
      error = {
        error: reason(err),
        attempted: 'Running the browser’s own install dialog (Install app)',
      }
      refresh()
    } finally {
      installing = false
    }
  }

  async function copyLink(): Promise<void> {
    error = null
    try {
      await navigator.clipboard.writeText(window.location.origin)
      copied = true
    } catch (err) {
      error = {
        error: m.pwa_install_copy_failed({ reason: reason(err) }),
        attempted: 'Copying the app link to the clipboard (Install app)',
      }
    }
  }

  onMount(() => {
    return onInstallChange(() => {
      if (open) refresh()
    })
  })
</script>

<Dialog.Root {open} {onOpenChange}>
  <Dialog.Content class="max-w-md" data-testid="install-app-dialog" data-kind={guide?.kind}>
    <Dialog.Header>
      <Dialog.Title>{m.member_welcome_install()}</Dialog.Title>
      <Dialog.Description>
        {m.pwa_install_description()}
      </Dialog.Description>
    </Dialog.Header>

    {#if guide?.kind === 'installed'}
      <p class="text-sm" data-testid="install-installed">
        {m.pwa_install_already()}
      </p>
    {:else if guide?.kind === 'just-installed'}
      <p class="flex items-center gap-2 text-sm" data-testid="install-done">
        <Check class="size-4 text-primary" aria-hidden="true" />
        {m.pwa_install_done()}
      </p>
    {:else if guide?.kind === 'insecure'}
      <p class="text-sm" data-testid="install-insecure">
        {m.pwa_install_insecure()}
      </p>
    {:else if guide?.kind === 'native'}
      <Button disabled={installing} onclick={() => void install()} data-testid="install-native">
        {#if installing}<LoaderCircle class="size-4 animate-spin" aria-hidden="true" />{/if}
        {m.pwa_install_button()}
      </Button>
    {:else if guide?.kind === 'steps'}
      <ol class="list-decimal space-y-1.5 pl-5 text-sm" data-testid="install-steps">
        {#each guide.steps as step (step)}<li>{step}</li>{/each}
      </ol>
      {#if guide.note}<p class="text-xs text-muted-foreground">{guide.note}</p>{/if}
    {:else if guide?.kind === 'unsupported'}
      <p class="text-sm" data-testid="install-unsupported">{guide.message}</p>
      <Button
        variant="outline"
        size="sm"
        class="justify-self-start"
        onclick={() => void copyLink()}
        data-testid="install-copy-link"
      >
        {#if copied}<Check class="size-4" aria-hidden="true" /> {m.pwa_install_link_copied()}{:else}<Copy
            class="size-4"
            aria-hidden="true"
          /> {m.pwa_install_copy_link()}{/if}
      </Button>
    {/if}

    {#if error}<ErrorNotice
        testid="install-error"
        error={error.error}
        attempted={error.attempted}
      />{/if}
  </Dialog.Content>
</Dialog.Root>
