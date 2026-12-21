<script lang="ts">
  import { SearchField } from '$lib/components/ui/search-field'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const createError = $derived(form?.action === 'create' ? shownErrorOf(form) : null)
  const tagsError = $derived(form?.action === 'tags' ? shownErrorOf(form) : null)

  /** Owlery's tag filter: every selected tag must be on the email; or only the untagged ones. */
  let selected = $state<string[]>([])
  let untaggedOnly = $state(false)
  let query = $state('')
  let editing = $state<string | null>(null)
  const allTags = $derived([...new Set(data.emails.flatMap((e) => e.tags))].sort((a, b) => a.localeCompare(b)))
  const shown = $derived(
    data.emails.filter((e) => {
      if (untaggedOnly && e.tags.length > 0) return false
      if (selected.length > 0 && !selected.every((t) => e.tags.includes(t))) return false
      const q = query.trim().toLowerCase()
      return !q || e.name.toLowerCase().includes(q) || e.subject.toLowerCase().includes(q) || e.tags.some((t) => t.includes(q))
    }),
  )
  function toggle(tag: string) {
    untaggedOnly = false
    selected = selected.includes(tag) ? selected.filter((t) => t !== tag) : [...selected, tag]
  }
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
</script>

<svelte:head><title>{docTitle(m.email_owl_emails_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader title={m.email_owl_emails_title()} description={m.email_owl_emails_description()} />

{#if data.email.isAdmin}
  <form
    method="POST"
    action="?/create"
    class="mt-5 grid max-w-3xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
    use:enhance
    data-testid="owl-email-create"
  >
    <div class="grid gap-1.5">
      <Label for="owl-email-name">{m.email_owl_emails_new()}</Label>
      <Input id="owl-email-name" name="name" required placeholder={m.email_owl_emails_name_placeholder()} />
    </div>
    <div class="grid gap-1.5">
      <Label for="owl-email-tags">{m.email_template_tags()}</Label>
      <Input id="owl-email-tags" name="tags" placeholder={m.email_template_tags_placeholder()} />
    </div>
    <Button type="submit">{m.email_owl_emails_create()}</Button>
    <div class="grid gap-1.5 sm:col-span-3">
      <Label for="owl-email-description">{m.email_template_description()}</Label>
      <Input id="owl-email-description" name="description" placeholder={m.email_template_description_placeholder()} />
    </div>
    {#if createError}<ErrorNotice {...createError} class="sm:col-span-2" />{/if}
  </form>
{/if}

{#if data.emails.length > 0}
  <div class="mt-6 flex flex-wrap items-center gap-2" data-testid="owl-email-filter">
    <SearchField bind:value={query} placeholder={m.email_template_search()} aria-label={m.email_template_search()} containerClass="w-56" />
    {#each allTags as tag (tag)}
      <Button
        variant={selected.includes(tag) ? 'secondary' : 'ghost'}
        size="xs"
        aria-pressed={selected.includes(tag)}
        class={selected.includes(tag) ? 'font-medium' : 'font-normal text-muted-foreground'}
        onclick={() => toggle(tag)}>{tag}</Button
      >
    {/each}
    {#if allTags.length > 0}
      <Button
        variant={untaggedOnly ? 'secondary' : 'ghost'}
        size="xs"
        aria-pressed={untaggedOnly}
        class={untaggedOnly ? 'font-medium' : 'font-normal text-muted-foreground'}
        onclick={() => {
          untaggedOnly = !untaggedOnly
          selected = []
        }}>{m.email_template_untagged()}</Button
      >
    {/if}
  </div>
{/if}
{#if tagsError}<ErrorNotice {...tagsError} class="mt-3" />{/if}

{#if data.emails.length === 0}
  <p class="mt-6 text-sm text-muted-foreground" data-testid="owl-emails-empty">{m.email_owl_emails_empty()}</p>
{:else if shown.length === 0}
  <p class="mt-4 text-sm text-muted-foreground">{m.email_template_none_match()}</p>
{:else}
  <ul class="mt-4 divide-y divide-border rounded-lg border border-border" data-testid="owl-emails">
    {#each shown as e (e.id)}
      <li class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50 sm:px-5">
        <a class="min-w-0 flex-1" href={resolve(`/m/email/marketing/emails/${e.id}`)} data-testid={`owl-email-row-${e.name}`}>
          <span class="block truncate text-sm font-medium">{e.name}</span>
          <span class="block truncate text-xs text-muted-foreground">{e.subject}</span>
          {#if e.description}<span class="block truncate text-xs text-muted-foreground">{e.description}</span>{/if}
        </a>
        {#if editing === e.id}
          <form method="POST" action="?/tags" class="flex items-center gap-1.5" use:enhance={() => async ({ update }) => {
            await update({ reset: false })
            editing = null
          }}>
            <input type="hidden" name="id" value={e.id} />
            <Input name="tags" value={e.tags.join(', ')} class="h-7 w-56 text-xs" placeholder={m.email_template_tags_placeholder()} />
            <Button type="submit" size="xs">{m.graph_save()}</Button>
          </form>
        {:else}
          <span class="flex flex-wrap items-center gap-1">
            {#each e.tags as tag (tag)}<span class="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{tag}</span>{/each}
            {#if data.email.isAdmin}
              <Button variant="link" class="h-auto p-0 text-xs font-normal text-muted-foreground" onclick={() => (editing = e.id)}>{m.email_template_edit_tags()}</Button>
            {/if}
          </span>
        {/if}
        <span class="text-xs text-muted-foreground">{m.email_edited({ date: when(e.updatedAt) })}</span>
      </li>
    {/each}
  </ul>
{/if}
