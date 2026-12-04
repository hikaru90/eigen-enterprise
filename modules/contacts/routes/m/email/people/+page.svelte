<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the tag filter links add a query string to resolve() */
  import type { load, actions } from './+page.server'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import { changeSharing } from '../../../../client'
  import ContactList from '../../../../ui/contact-list.svelte'
  import ContactsPrivacyNote from '../../../../ui/contacts-privacy-note.svelte'
  import NextUpStrip from '../../../../ui/next-up-strip.svelte'

  /** /m/email/people: the assistant's "Next up", then everyone you know (by tag, by search). */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()

  const base = resolve('/m/email/people')
  const filtered = $derived(data.filter.tag !== '' || data.filter.q.trim() !== '')
  const logError = $derived(
    form && 'error' in form && typeof form.error === 'string' && form.action === 'log' && form.id
      ? { id: form.id, message: form.error, agent: shownErrorOf(form)?.agent ?? null }
      : null,
  )

  const deleteError = $derived(
    form && 'action' in form && form.action === 'delete' ? shownErrorOf(form) : null,
  )
  const deleted = $derived(form && !('error' in form) && form.action === 'delete')

  /** The list filtered by this tag (null = every tag), keeping the search. */
  function tagHref(tag: string | null): string {
    const q = data.filter.q.trim()
    const query = [
      tag ? `tag=${encodeURIComponent(tag)}` : null,
      q ? `q=${encodeURIComponent(q)}` : null,
    ].filter(Boolean)
    return query.length > 0 ? `${base}?${query.join('&')}` : base
  }
</script>

<svelte:head><title>{docTitle(m.contacts_title(), m.dashboard_section_email())}</title></svelte:head>

<SectionHeader title={m.contacts_title()} testid="contacts-header">
  {#snippet info()}<ContactsPrivacyNote />{/snippet}
  {#snippet actions()}
    <Button variant="ghost" href="/m/email/people/settings" data-testid="contact-settings"
      >{m.wish_area_settings()}</Button
    >
    <Button variant="outline" href="/m/email/people/pipeline" data-testid="contact-pipeline"
      >{m.contacts_pipeline()}</Button
    >
    <Button variant="outline" href="/m/email/people/import" data-testid="contact-import"
      >{m.contacts_import()}</Button
    >
    <Button href="/m/email/people/new" data-testid="contact-add">{m.contacts_add_a_contact()}</Button>
  {/snippet}
</SectionHeader>

<div class="mt-4"><NextUpStrip today={data.today} {logError} /></div>

<SectionHeader
  title={`${m.contacts_everyone_title()} · ${data.contacts.length}`}
  description={m.contacts_everyone_description()}
  testid="contacts-section"
/>
<div class="mt-3 grid gap-3">
  <form
    method="GET"
    action={base}
    class="flex max-w-2xl flex-wrap items-center gap-2"
    role="search"
    data-testid="contacts-search"
  >
    {#if data.filter.tag}<input type="hidden" name="tag" value={data.filter.tag} />{/if}
    <Input
      class="min-w-56 flex-1"
      type="search"
      name="q"
      aria-label={m.contacts_search_placeholder()}
      placeholder={m.contacts_search_placeholder()}
      value={data.filter.q}
    />
    <Button type="submit" variant="outline">{m.contacts_search()}</Button>
  </form>
  <nav class="flex flex-wrap gap-1.5" aria-label={m.questions_filter_tags_label()} data-testid="contacts-tags">
    <a
      href={tagHref(null)}
      aria-current={data.filter.tag === '' ? 'page' : undefined}
      class="rounded-full border px-3 py-1 text-xs {data.filter.tag === ''
        ? 'border-foreground bg-muted font-medium'
        : 'border-border text-muted-foreground hover:text-foreground'}">{m.questions_filter_all()}</a
    >
    {#each data.tags as tag (tag)}
      <a
        href={tagHref(tag)}
        aria-current={data.filter.tag === tag ? 'page' : undefined}
        class="rounded-full border px-3 py-1 text-xs {data.filter.tag === tag
          ? 'border-foreground bg-muted font-medium'
          : 'border-border text-muted-foreground hover:text-foreground'}">{tag}</a
      >
    {/each}
  </nav>
  {#if deleteError}<ErrorNotice {...deleteError} />{/if}
  {#if deleted}<p class="text-sm text-muted-foreground" role="status" data-testid="contact-deleted">
      {m.contacts_deleted()}
    </p>{/if}
  <ContactList
    contacts={data.contacts}
    today={data.today}
    sharing={{ choices: data.choices, change: changeSharing, onchanged: () => invalidateAll() }}
    deletable
    empty={filtered
      ? m.contacts_empty_filtered()
      : m.contacts_empty()}
  />
</div>
