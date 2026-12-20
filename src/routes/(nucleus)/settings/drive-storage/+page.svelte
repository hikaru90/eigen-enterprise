<script lang="ts">
  import type { PageProps } from './$types'
  import { untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings → Drive storage: the disk (default) or an S3 bucket, and copying
   * the existing files over. A client of the drive.storage_* tools.
   */
  let { data, form }: PageProps = $props()

  // The load runs again after every action (enhance's update), so the saved state is always data's.
  const storage = $derived(data.storage)
  const s3 = $derived(storage.s3)
  const copy = $derived(storage.copy)

  // Seeded once from the saved settings; the secret is never sent to the page.
  const initial = untrack(() => data.storage.s3)
  let bucket = $state(initial?.bucket ?? '')
  let region = $state(initial?.region ?? '')
  let endpoint = $state(initial?.endpoint ?? '')
  let prefix = $state(initial?.prefix ?? '')
  let pathStyle = $state(initial?.pathStyle ?? false)
  let accessKeyId = $state(initial?.accessKeyId ?? '')
  let secretAccessKey = $state('')
  let busy = $state<'test' | 'save' | 'copy' | null>(null)

  const feedback = (action: string) =>
    form && form.action === action ? (form as { ok?: boolean; error?: string; agent?: AgentReport }) : null

  const stateLabel = (s: string) =>
    s === 'running'
      ? m.drive_storage_copy_running()
      : s === 'done'
        ? m.drive_storage_copy_done()
        : s === 'failed'
          ? m.drive_storage_copy_failed()
          : m.drive_storage_copy_idle()

  /** After starting the copy: refresh the status a bounded number of times while it runs. */
  async function followCopy() {
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 1500))
      await invalidateAll()
      if (data.storage.copy.state !== 'running') break
    }
  }

  const input =
    'border-input bg-card h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring'
  const primary =
    'h-9 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50'
  const secondary =
    'h-9 border border-border px-3 text-xs hover:border-primary disabled:cursor-not-allowed disabled:opacity-50'
</script>

<svelte:head>
  <title>{docTitle(m.drive_storage_title(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.drive_storage_title()}>
  {#snippet description()}
    {m.drive_storage_intro()}
  {/snippet}
</SettingsHeader>
<p class="mt-4 text-xs font-medium" data-testid="drive-storage-backend">
  {s3 ? m.drive_storage_now_s3({ bucket: s3.bucket }) : m.drive_storage_now_local()}
</p>

<section class="mt-8 space-y-3" data-testid="drive-storage-s3">
  <h3 class="text-sm font-semibold">{m.drive_storage_s3_heading()}</h3>
  <p class="text-xs text-foreground/60">{m.drive_storage_s3_help()}</p>
  <form
    method="post"
    action="?/save"
    class="space-y-3"
    use:enhance={({ action }) => {
      const which = action.search.includes('test') ? 'test' : 'save'
      busy = which
      return async ({ result, update }) => {
        if (which === 'save' && result.type === 'success') secretAccessKey = ''
        await update({ reset: false })
        busy = null
      }
    }}
  >
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div class="space-y-1">
        <label class="text-xs" for="ds-bucket">{m.drive_storage_bucket()}</label>
        <input id="ds-bucket" name="bucket" class={input} required bind:value={bucket} />
      </div>
      <div class="space-y-1">
        <label class="text-xs" for="ds-region">{m.drive_storage_region()}</label>
        <input id="ds-region" name="region" class={input} required placeholder="eu-central-1" bind:value={region} />
      </div>
      <div class="space-y-1 sm:col-span-2">
        <label class="text-xs" for="ds-endpoint">{m.drive_storage_endpoint()}</label>
        <input
          id="ds-endpoint"
          name="endpoint"
          class={input}
          placeholder="https://fsn1.your-objectstorage.com"
          bind:value={endpoint}
        />
      </div>
      <div class="space-y-1">
        <label class="text-xs" for="ds-prefix">{m.drive_storage_prefix()}</label>
        <input id="ds-prefix" name="prefix" class={input} bind:value={prefix} />
      </div>
      <label class="flex items-center gap-2 self-end pb-2 text-xs">
        <input type="checkbox" name="path_style" bind:checked={pathStyle} />
        {m.drive_storage_path_style()}
      </label>
      <div class="space-y-1">
        <label class="text-xs" for="ds-access">{m.drive_storage_access_key_id()}</label>
        <input id="ds-access" name="access_key_id" class={input} required autocomplete="off" bind:value={accessKeyId} />
      </div>
      <div class="space-y-1">
        <label class="text-xs" for="ds-secret">{m.drive_storage_secret()}</label>
        <input
          id="ds-secret"
          name="secret_access_key"
          type="password"
          class={input}
          required={!s3}
          autocomplete="off"
          placeholder={s3 ? m.drive_storage_secret_saved() : ''}
          bind:value={secretAccessKey}
        />
      </div>
    </div>
    <div class="flex flex-wrap gap-2">
      <button type="submit" formaction="?/test" class={secondary} disabled={busy !== null} data-testid="drive-storage-test">
        {m.drive_storage_test()}
      </button>
      <button type="submit" class={primary} disabled={busy !== null} data-testid="drive-storage-save">
        {m.drive_storage_save()}
      </button>
    </div>
    {#if feedback('test')?.ok}
      <p class="text-xs text-foreground/70" data-testid="drive-storage-test-ok">{m.drive_storage_test_ok()}</p>
    {/if}
    {#if feedback('save')?.ok}
      <p class="text-xs text-foreground/70">{m.drive_storage_saved()}</p>
    {/if}
    {#each ['test', 'save'] as which (which)}
      {#if feedback(which)?.error}
        <ErrorNotice
          class="text-xs"
          error={feedback(which)?.error ?? ''}
          agent={feedback(which)?.agent ?? null}
          attempted={which === 'test' ? 'Testing the Drive S3 bucket' : 'Saving the Drive S3 settings'}
        />
      {/if}
    {/each}
  </form>
</section>

{#if s3}
  <section class="mt-10 space-y-3" data-testid="drive-storage-copy">
    <h3 class="text-sm font-semibold">{m.drive_storage_copy_heading()}</h3>
    <p class="text-xs text-foreground/60">{m.drive_storage_copy_help()}</p>
    <p class="text-xs" data-testid="drive-storage-copy-status">
      {m.drive_storage_copy_status({
        state: stateLabel(copy.state),
        copied: copy.copied,
        skipped: copy.skipped,
        failed: copy.failed,
        total: copy.total,
      })}
    </p>
    {#if copy.error}
      <p class="text-xs text-destructive">{copy.error}</p>
    {/if}
    <div class="flex flex-wrap gap-2">
      <form
        method="post"
        action="?/copy"
        use:enhance={() => {
          busy = 'copy'
          return async ({ result, update }) => {
            await update({ reset: false })
            busy = null
            if (result.type === 'success') await followCopy()
          }
        }}
      >
        <button type="submit" class={primary} disabled={busy !== null || copy.state === 'running'} data-testid="drive-storage-copy-start">
          {m.drive_storage_copy_start()}
        </button>
      </form>
      <button type="button" class={secondary} onclick={() => invalidateAll()}>{m.drive_storage_refresh()}</button>
    </div>
    {#if feedback('copy')?.error}
      <ErrorNotice
        class="text-xs"
        error={feedback('copy')?.error ?? ''}
        agent={feedback('copy')?.agent ?? null}
        attempted="Starting the copy of Drive files to S3"
      />
    {/if}
  </section>
{/if}
