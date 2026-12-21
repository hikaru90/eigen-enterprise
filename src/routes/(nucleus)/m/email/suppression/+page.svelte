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
  import { Textarea } from '$lib/components/ui/textarea'
  /* eslint-disable svelte/no-navigation-without-resolve -- paging links carry a query string on resolve('/m/email/suppression') */
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const feedback = (action: string) =>
    form && form.action === action
      ? (form as { ok?: boolean; error?: string; email?: string })
      : null
  const addError = $derived(shownErrorOf(feedback('add')))
  const removeError = $derived(shownErrorOf(feedback('remove')))
  const addManyError = $derived(shownErrorOf(feedback('addMany')))
  const addedMany = $derived(
    form && form.action === 'addMany' && 'added' in form ? (form as { added: number; alreadyListed: number }) : null,
  )
  const pageHref = (p: number) =>
    `${base}?${[
      ['q', data.q],
      ['reason', data.reason],
      ['page', p > 1 ? String(p) : ''],
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')}`
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
  const base = resolve('/m/email/suppression')
  /** Why an address is on the list, in the reader's language. */
  const REASON_LABEL: Record<string, () => string> = {
    HARD_BOUNCE: m.email_suppression_reason_hard_bounce,
    COMPLAINT: m.email_suppression_reason_complaint,
    MANUAL: m.email_suppression_reason_manual,
  }
</script>

<svelte:head><title>{docTitle(m.email_suppression_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_suppression_title()}
  description={m.email_suppression_description()}
/>

{#if data.email.isAdmin}
  <form
    method="POST"
    action="?/add"
    class="mt-5 flex max-w-2xl flex-wrap items-end gap-3"
    use:enhance
    data-testid="suppression-add"
  >
    <div class="grid min-w-60 flex-1 gap-1.5">
      <Label for="suppress-email">{m.email_suppression_add_label()}</Label>
      <Input
        id="suppress-email"
        name="email"
        type="email"
        required
        placeholder={m.email_suppression_placeholder()}
      />
    </div>
    <Button type="submit" variant="outline">{m.email_suppression_suppress()}</Button>
    {#if addError}<ErrorNotice {...addError} class="w-full" />{/if}
  </form>
{/if}
{#if data.email.isAdmin}
  <details class="mt-4 max-w-2xl" data-testid="suppression-add-many">
    <summary class="cursor-pointer text-sm">{m.email_suppression_add_many()}</summary>
    <form method="POST" action="?/addMany" class="mt-2 grid gap-2" use:enhance>
      <Label for="suppress-many">{m.email_suppression_add_many_label()}</Label>
      <Textarea id="suppress-many" name="emails" rows={5} required placeholder={m.email_suppression_add_many_placeholder()} />
      <div><Button type="submit" variant="outline">{m.email_suppression_suppress()}</Button></div>
      {#if addedMany}<p class="text-xs text-muted-foreground" data-testid="suppression-added-many">
          {m.email_suppression_added_many({ added: addedMany.added, already: addedMany.alreadyListed })}
        </p>{/if}
      {#if addManyError}<ErrorNotice {...addManyError} />{/if}
    </form>
  </details>
{/if}
{#if removeError}<ErrorNotice {...removeError} class="mt-3" />{/if}

<p class="mt-6 text-sm text-muted-foreground" data-testid="suppression-stats">
  {m.email_suppression_stats({
    bounces: data.stats.HARD_BOUNCE,
    complaints: data.stats.COMPLAINT,
    manual: data.stats.MANUAL,
  })}
</p>

<form method="GET" action={base} class="mt-3 flex flex-wrap items-center gap-2">
  <SearchField
    name="q"
    value={data.q}
    placeholder={m.email_suppression_search_placeholder()}
    aria-label={m.email_suppression_search_placeholder()}
    containerClass="w-64"
  />
  <label class="sr-only" for="suppression-reason">{m.email_suppression_reason()}</label>
  <select id="suppression-reason" name="reason" class="h-9 rounded-md border border-input bg-transparent px-2 text-sm">
    <option value="" selected={data.reason === ''}>{m.email_suppression_all_reasons()}</option>
    {#each Object.keys(REASON_LABEL) as r (r)}<option value={r} selected={data.reason === r}>{REASON_LABEL[r]!()}</option>{/each}
  </select>
  <Button type="submit" variant="ghost">{m.email_search()}</Button>
</form>

{#if data.suppressions.length === 0}
  <p class="mt-4 text-sm text-muted-foreground" data-testid="suppression-empty">
    {data.q || data.reason ? m.email_suppression_no_match() : m.email_suppression_empty()}
  </p>
{:else}
  <ul
    class="mt-4 divide-y divide-border rounded-lg border border-border"
    data-testid="suppression-list"
  >
    {#each data.suppressions as s (s.email)}
      <li
        class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:px-5"
        data-testid={`suppressed-${s.email}`}
      >
        <span class="min-w-0 flex-1 truncate text-sm">{s.email}</span>
        <span class="text-xs text-muted-foreground"
          >{REASON_LABEL[s.reason]?.() ?? s.reason} · {when(s.createdAt)}</span
        >
        {#if data.email.isAdmin}
          <form method="POST" action="?/remove" use:enhance>
            <input type="hidden" name="email" value={s.email} />
            <Button type="submit" variant="ghost">{m.coworkers_remove()}</Button>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

{#if data.pages > 1}
  <nav class="mt-3 flex items-center gap-3 text-sm" data-testid="suppression-pages">
    {#if data.page > 1}<a class="underline-offset-4 hover:underline" href={pageHref(data.page - 1)}>{m.email_suppression_newer()}</a>{/if}
    <span class="text-muted-foreground">{m.email_suppression_page({ page: data.page, pages: data.pages, total: data.total })}</span>
    {#if data.page < data.pages}<a class="underline-offset-4 hover:underline" href={pageHref(data.page + 1)}>{m.email_suppression_older()}</a>{/if}
  </nav>

{/if}
