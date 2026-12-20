<script lang="ts">
  import type { ArtifactPanel } from './artifact-panel-state.svelte'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import FileDown from '@lucide/svelte/icons/file-down'
  import X from '@lucide/svelte/icons/x'
  import { resolve } from '$app/paths'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The artifact beside the chat: the page or deck rendered in a sandboxed
   * frame (scripts only — no same origin, so no session or cookies), Open in
   * Drive, Export PDF. On phones it covers the screen above the chat.
   */
  let { panel }: { panel: ArtifactPanel } = $props()
</script>

{#if panel.open}
  <section
    aria-label={m.chat_artifact_label()}
    data-testid="artifact-panel"
    class="fixed inset-0 z-[60] flex min-h-0 flex-col bg-background md:relative md:inset-auto md:z-auto md:min-w-[22rem] md:flex-1 md:border-l md:border-border"
  >
    <header class="@container flex h-12 shrink-0 items-center gap-1 border-b border-border px-3 pt-[env(safe-area-inset-top)]">
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13px] font-medium" data-testid="artifact-name">{panel.view?.name ?? m.chat_artifact_opening()}</p>
        {#if panel.view?.kind === 'deck'}
          <p class="text-[13px] text-muted-foreground">{panel.view.slideCount === 1 ? m.chat_artifact_slides_one({ count: panel.view.slideCount }) : m.chat_artifact_slides_many({ count: String(panel.view.slideCount) })}</p>
        {/if}
      </div>
      {#if panel.view}
        <!-- The header's own width decides (owner: nothing may be cut off): the labels only when
             there is room; below 32rem the actions are their icons, the names stay for screen readers. -->
        <Button
          variant="ghost"
          href={resolve('/(nucleus)/drive/[...path]', { path: `file/${panel.view.fileId}` })}
          class="shrink-0 text-foreground/70"
          title={m.chat_artifact_open_drive()}
          data-testid="artifact-open-drive"
        >
          <ExternalLink class="size-4" aria-hidden="true" strokeWidth={1.75} />
          <span class="hidden @lg:inline">{m.chat_artifact_open_drive()}</span>
          <span class="sr-only @lg:hidden">{m.chat_artifact_open_drive()}</span>
        </Button>
        <Button
          variant="ghost"
          class="shrink-0 text-foreground/70"
          title={m.chat_artifact_export_pdf()}
          disabled={panel.exported.status === 'exporting'}
          onclick={() => panel.exportPdf()}
          data-testid="artifact-export-pdf"
        >
          <FileDown class="size-4" aria-hidden="true" strokeWidth={1.75} />
          <span class="hidden @lg:inline">{panel.exported.status === 'exporting' ? m.chat_artifact_exporting() : m.chat_artifact_export_pdf()}</span>
          <span class="sr-only @lg:hidden">{panel.exported.status === 'exporting' ? m.chat_artifact_exporting() : m.chat_artifact_export_pdf()}</span>
        </Button>
        {#if panel.view.kind === 'deck'}
          <Button
            variant="ghost"
            class="shrink-0 text-foreground/70"
            title={m.chat_artifact_export_pptx()}
            disabled={panel.exported.status === 'exporting'}
            onclick={() => panel.exportPptx()}
            data-testid="artifact-export-pptx"
          >
            <FileDown class="size-4" aria-hidden="true" strokeWidth={1.75} />
            <span class="hidden @lg:inline">{m.chat_artifact_export_pptx()}</span>
            <span class="sr-only @lg:hidden">{m.chat_artifact_export_pptx()}</span>
          </Button>
        {/if}
      {/if}
      <Button
        variant="ghost"
        size="icon"
        class="shrink-0 text-foreground/60"
        aria-label={m.chat_artifact_close()}
        onclick={() => panel.close()}
        data-testid="artifact-close"
      >
        <X class="size-4" aria-hidden="true" strokeWidth={1.75} />
      </Button>
    </header>
    {#if panel.exported.status === 'done'}
      <p class="border-b border-border px-3 py-1.5 text-[13px]" data-testid="artifact-exported">
        {m.chat_artifact_saved_before()} <a class="underline" href={resolve('/(nucleus)/drive/[...path]', { path: `file/${panel.exported.fileId}` })}>{panel.exported.name}</a> {m.chat_artifact_saved_after()}
      </p>
    {:else if panel.exported.status === 'failed'}
      <p class="border-b border-border px-3 py-1.5 text-[13px] text-destructive" role="alert">{panel.exported.message}</p>
    {/if}
    <div class="relative min-h-0 flex-1 bg-muted/30">
      {#if panel.status === 'failed'}
        <p class="p-4 text-[13px] text-destructive" role="alert" data-testid="artifact-error">{panel.error}</p>
      {:else if panel.view}
        {#key panel.view.viewUrl}
          <iframe
            title={panel.view.name}
            src={panel.view.viewUrl}
            sandbox="allow-scripts"
            referrerpolicy="no-referrer"
            class="size-full border-0 bg-white"
            data-testid="artifact-frame"
          ></iframe>
        {/key}
      {/if}
      {#if panel.status === 'loading'}
        <p class="absolute right-3 top-2 text-[13px] text-muted-foreground" aria-live="polite">{m.chat_artifact_updating()}</p>
      {/if}
    </div>
  </section>
{/if}
