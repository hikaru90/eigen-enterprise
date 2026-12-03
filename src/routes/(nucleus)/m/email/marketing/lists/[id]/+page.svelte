<script lang="ts">
  import type { PageProps } from './$types'
  /* eslint-disable svelte/no-navigation-without-resolve -- the status filter links add a query string to resolve() */
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const l = $derived(data.list)
  const base = $derived(resolve(`/m/email/marketing/lists/${data.list.id}`))
  const feedback = (action: string) =>
    form && form.action === action
      ? (form as {
          ok?: boolean
          error?: string
          email?: string
          status?: string
          created?: boolean
          added?: number
          updated?: number
          invalid?: string[]
        })
      : null
  const addError = $derived(shownErrorOf(feedback('add')))
  const settingsError = $derived(shownErrorOf(feedback('settings')))
  const STATUS: Record<string, () => string> = {
    subscribed: m.email_contact_status_subscribed,
    pending: m.email_contact_status_pending,
    unsubscribed: m.email_public_unsubscribed_short,
  }
  const REASON: Record<string, () => string> = {
    UNSUBSCRIBED: m.email_contact_reason_unsubscribed,
    BOUNCED: m.email_contact_reason_bounced,
    COMPLAINED: m.email_contact_reason_complained,
  }
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
</script>

<svelte:head><title>{docTitle(m.email_lists_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a
    class="text-[13px] text-muted-foreground hover:text-foreground"
    href={resolve('/m/email/marketing/lists')}>{m.email_list_back()}</a
  >
  <h2 class="mt-2 text-base font-semibold tracking-tight" data-testid="list-name">{l.name}</h2>
  {#if l.description}<p class="mt-1 text-sm text-muted-foreground">{l.description}</p>{/if}
</div>

<div class="mt-6 grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
  <div class="min-w-0">
    {#if data.email.isAdmin}
      <form
        method="POST"
        action="?/add"
        class="grid max-w-3xl gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end"
        use:enhance
        data-testid="contact-add"
      >
        <div class="grid gap-1.5">
          <Label for="contact-email">{m.email_list_add_contact()}</Label>
          <Input
            id="contact-email"
            name="email"
            type="email"
            required
            placeholder={m.email_suppression_placeholder()}
          />
        </div>
        <div class="grid gap-1.5">
          <Label for="contact-first">{m.email_first_name()}</Label>
          <Input id="contact-first" name="firstName" />
        </div>
        <div class="grid gap-1.5">
          <Label for="contact-last">{m.email_last_name()}</Label>
          <Input id="contact-last" name="lastName" />
        </div>
        <Button type="submit">{m.email_add()}</Button>
        {#if feedback('add')?.ok}
          <p class="text-sm sm:col-span-4" role="status" data-testid="contact-added">
            {feedback('add')?.created
              ? feedback('add')?.status === 'pending'
                ? m.email_list_added_pending({ email: feedback('add')?.email ?? '' })
                : m.email_list_added_subscribed({ email: feedback('add')?.email ?? '' })
              : m.email_list_added_existing({ email: feedback('add')?.email ?? '' })}
          </p>
        {/if}
        {#if addError}<ErrorNotice {...addError} class="sm:col-span-4" />{/if}
      </form>
    {/if}

    <nav class="mt-6 flex gap-1 text-[13px]" aria-label={m.email_list_filter_contacts()}>
      {#each [['', m.email_list_filter_all()], ['subscribed', m.email_contact_status_subscribed()], ['pending', m.email_list_filter_waiting()], ['unsubscribed', m.email_public_unsubscribed_short()]] as [s, label] (s)}
        <a
          class="rounded px-2 py-1 {data.status === s
            ? 'bg-muted font-medium'
            : 'text-muted-foreground hover:text-foreground'}"
          href={s ? `${base}?status=${s}` : base}>{label}</a
        >
      {/each}
    </nav>
    {#if data.contacts.length === 0}
      <p class="mt-3 text-sm text-muted-foreground" data-testid="contacts-empty">
        {data.status ? m.email_list_no_contacts_status() : m.email_list_no_contacts()}
      </p>
    {:else}
      <ul
        class="mt-3 divide-y divide-border rounded-lg border border-border"
        data-testid="contacts"
      >
        {#each data.contacts as c (c.id)}
          <li
            class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:px-5"
            data-testid={`contact-${c.email}`}
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm">{c.email}</span>
              {#if c.name}<span class="block truncate text-xs text-muted-foreground">{c.name}</span
                >{/if}
            </span>
            <span class="text-xs text-muted-foreground" data-testid="contact-status"
              >{STATUS[c.status]?.() ?? c.status}{c.reason ? ` (${REASON[c.reason]?.() ?? c.reason})` : ''} · {when(
                c.createdAt,
              )}</span
            >
            {#if data.email.isAdmin}
              <form method="POST" action="?/remove" use:enhance>
                <input type="hidden" name="id" value={c.id} />
                <Button type="submit" size="sm" variant="ghost">{m.coworkers_remove()}</Button>
              </form>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if data.email.isAdmin}
    <aside class="flex flex-col gap-6">
      <form
        method="POST"
        action="?/settings"
        class="grid gap-3 rounded-lg border border-border px-4 py-3"
        use:enhance
      >
        <h3 class="text-sm font-medium">{m.email_list_settings()}</h3>
        <div class="grid gap-1.5">
          <Label for="list-name">{m.coworkers_field_name()}</Label>
          <Input id="list-name" name="name" value={l.name} required />
        </div>
        <div class="grid gap-1.5">
          <Label for="list-desc">{m.email_list_description_label()}</Label>
          <Input id="list-desc" name="description" value={l.description ?? ''} />
        </div>
        <label class="flex items-start gap-2 text-sm">
          <input type="checkbox" name="doubleOptIn" class="mt-1" checked={l.doubleOptIn} /> {m.email_list_doi_setting()}
        </label>
        <label class="flex items-start gap-2 text-sm">
          <input type="checkbox" name="publicSignup" class="mt-1" checked={l.publicSignup} /> {m.email_list_public_signup()}
        </label>
        {#if l.publicSignup}
          <p class="flex items-center gap-1 text-xs text-muted-foreground">
            <code class="truncate font-mono">{data.signupUrl}</code><CopyButton
              value={data.signupUrl}
              label={m.email_list_copy_signup()}
            />
          </p>
        {/if}
        <Button type="submit" size="sm" variant="outline">{m.email_list_save_settings()}</Button>
        {#if settingsError}<ErrorNotice {...settingsError} />{/if}
      </form>

      <form
        method="POST"
        action="?/import"
        class="grid gap-2 rounded-lg border border-border px-4 py-3"
        use:enhance
      >
        <h3 class="text-sm font-medium">{m.email_import()}</h3>
        <p class="text-xs text-muted-foreground">
          {m.email_list_import_hint()}
        </p>
        <textarea
          name="csv"
          rows="5"
          class="rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs"
          placeholder={m.email_list_import_placeholder()}></textarea>
        <Button type="submit" size="sm" variant="outline">{m.email_import()}</Button>
        {#if feedback('import')?.ok}
          <p class="text-sm" role="status">
            {feedback('import')?.invalid?.length
              ? m.email_list_imported_skipped({
                  added: feedback('import')?.added ?? 0,
                  updated: feedback('import')?.updated ?? 0,
                  skipped: feedback('import')?.invalid?.join(', ') ?? '',
                })
              : m.email_list_imported({
                  added: feedback('import')?.added ?? 0,
                  updated: feedback('import')?.updated ?? 0,
                })}
          </p>
        {/if}
      </form>

      <form
        method="POST"
        action="?/delete"
        use:enhance={({ cancel }) => {
          if (!confirm(m.email_list_delete_confirm({ name: l.name }))) cancel()
        }}
      >
        <Button type="submit" size="sm" variant="ghost" class="text-destructive">{m.email_list_delete()}</Button
        >
      </form>
    </aside>
  {/if}
</div>
