<script lang="ts">
  import type { load, actions } from './+page.server'
  import { resolve } from '$app/paths'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import ImportFile from '../../../../../ui/import-file.svelte'
  import ImportPreview from '../../../../../ui/import-preview.svelte'

  /**
   * /m/email/people/import: read a vCard or CSV file (step 1), check who is
   * new and who you already have (step 2, nothing saved), import what you
   * confirm.
   */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()
  const errorFor = (action: string) =>
    form && 'error' in form && form.action === action ? form.error : null
  const agentFor = (action: string) =>
    form && 'action' in form && form.action === action ? (shownErrorOf(form)?.agent ?? null) : null
  const preview = $derived(form && 'preview' in form ? form.preview : null)
  const done = $derived(
    form && 'imported' in form && form.imported !== undefined && form.skipped !== undefined
      ? { imported: form.imported, skipped: form.skipped }
      : null,
  )
</script>

<svelte:head><title>{docTitle(m.contacts_import_title(), m.contacts_title())}</title></svelte:head>

<a class="text-sm text-muted-foreground hover:text-foreground" href={resolve('/m/email/people')}
  >{m.contacts_back_to_all()}</a
>
<div class="mt-3">
  <SectionHeader
    title={m.contacts_import_title()}
    description={data.visibility === 'team'
      ? m.contacts_import_description_team()
      : m.contacts_import_description_private()}
    testid="import-header"
  />
</div>

<div class="mt-5">
  {#if done}
    <div class="grid max-w-2xl gap-3" role="status" data-testid="import-done">
      <p class="text-sm">
        {done.imported.length === 1
          ? m.contacts_import_done_one({ count: done.imported.length })
          : m.contacts_import_done_other({ count: done.imported.length })}{#if done.skipped > 0}
          {done.skipped === 1
            ? m.contacts_import_skipped_one({ count: done.skipped })
            : m.contacts_import_skipped_other({ count: done.skipped })}{/if}
      </p>
      <div class="flex flex-wrap gap-2">
        <Button href={resolve('/m/email/people')}>{m.contacts_import_see_contacts()}</Button>
        <Button variant="outline" href={resolve('/m/email/people/import')}
          >{m.contacts_import_another()}</Button
        >
      </div>
    </div>
  {:else if preview}
    <ImportPreview
      {preview}
      visibility={data.visibility}
      error={errorFor('import')}
      agent={agentFor('import')}
    />
  {:else}
    <ImportFile error={errorFor('preview')} agent={agentFor('preview')} />
  {/if}
</div>
