<script lang="ts">
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import { Heading } from '$lib/components/ui/typography'
  import { SearchField } from '$lib/components/ui/search-field'
  import type { PageProps } from './$types'
  /* eslint-disable svelte/no-navigation-without-resolve -- the filter, search and page links add a query string to resolve() */
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { Textarea } from '$lib/components/ui/textarea'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const l = $derived(data.list)
  const base = $derived(resolve(`/m/email/marketing/lists/${data.list.id}`))
  /** Contacts ticked for removal (the page's own view state). */
  let picked = $state<string[]>([])
  /** Add a contact: "already confirmed" (cleared with the form once the contact is in). */
  let alreadyConfirmed = $state(false)
  const feedback = (action: string) =>
    form && form.action === action
      ? (form as {
          ok?: boolean
          error?: string
          email?: string
          status?: string
          created?: boolean
          doiError?: string | null
          added?: number
          updated?: number
          invalid?: string[]
          removed?: number
        })
      : null
  const errorOf = (action: string) => shownErrorOf(feedback(action))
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
  const href = (over: Record<string, string | null>) => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local query builder, never rendered
    const p = new URLSearchParams()
    const merged = { status: data.status || null, q: data.q || null, ...over }
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v)
    const qs = p.toString()
    return qs ? `${base}?${qs}` : base
  }
  function toggle(id: string, on: boolean) {
    picked = on ? [...picked, id] : picked.filter((x) => x !== id)
  }
</script>

<svelte:head><title>{docTitle(m.email_lists_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a class="type-body text-muted-foreground hover:text-foreground" href={resolve('/m/email/marketing/lists')}>{m.email_list_back()}</a>
  <div class="mt-2 flex flex-wrap items-center gap-3">
    <Heading level={2} data-testid="list-name">{l.emoji ? `${l.emoji} ` : ''}{l.name}</Heading>
    <span class="text-xs text-muted-foreground">{m.email_list_count({ count: l.total })}</span>
    {#if l.doubleOptIn}
      <a class="text-xs underline underline-offset-4" href={resolve(`/m/email/marketing/lists/${l.id}/confirmation`)} data-testid="list-confirmation-link"
        >{m.email_list_confirmation_mail()}</a
      >
    {/if}
  </div>
  {#if l.description}<p class="mt-1 text-sm text-muted-foreground">{l.description}</p>{/if}
</div>

<div class="mt-6 grid gap-8 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
  <div class="min-w-0">
    {#if data.email.isAdmin}
      <form method="POST" action="?/add" class="grid max-w-3xl gap-3 sm:grid-cols-[2fr_1fr_1fr]" use:enhance data-testid="contact-add">
        <div class="grid gap-1.5">
          <Label for="contact-email">{m.email_list_add_contact()}</Label>
          <Input id="contact-email" name="email" type="email" required placeholder={m.email_suppression_placeholder()} />
        </div>
        <div class="grid gap-1.5">
          <Label for="contact-first">{m.email_first_name()}</Label>
          <Input id="contact-first" name="firstName" />
        </div>
        <div class="grid gap-1.5">
          <Label for="contact-last">{m.email_last_name()}</Label>
          <Input id="contact-last" name="lastName" />
        </div>
        {#each l.fields as f (f)}
          <div class="grid gap-1.5">
            <Label for={`contact-prop-${f}`}><code class="font-mono text-xs">{f}</code></Label>
            <Input id={`contact-prop-${f}`} name={`prop:${f}`} />
          </div>
        {/each}
        <div class="flex flex-wrap items-center gap-3 sm:col-span-3">
          {#if l.doubleOptIn}
            <label class="flex items-center gap-2 text-sm">
              <Checkbox name="emailConfirmed" bind:checked={alreadyConfirmed} data-testid="contact-confirmed" /> {m.email_list_already_confirmed()}
            </label>
          {/if}
          <Button type="submit" class="ml-auto">{m.email_add()}</Button>
        </div>
        {#if feedback('add')?.ok}
          <p class="text-sm sm:col-span-3" role="status" data-testid="contact-added">
            {feedback('add')?.created
              ? feedback('add')?.status === 'pending'
                ? m.email_list_added_pending({ email: feedback('add')?.email ?? '' })
                : m.email_list_added_subscribed({ email: feedback('add')?.email ?? '' })
              : m.email_list_added_existing({ email: feedback('add')?.email ?? '' })}
          </p>
          {#if feedback('add')?.doiError}
            <p class="text-sm text-destructive sm:col-span-3" data-testid="contact-doi-error">
              {m.email_list_confirmation_failed({ reason: feedback('add')?.doiError ?? '' })}
            </p>
          {/if}
        {/if}
        {#if errorOf('add')}<ErrorNotice {...errorOf('add')!} class="sm:col-span-3" />{/if}
      </form>
    {/if}

    <div class="mt-6 flex flex-wrap items-center gap-3">
      <PillTabs
        tabs={([['', m.email_list_filter_all()], ['subscribed', m.email_contact_status_subscribed()], ['pending', m.email_list_filter_waiting()], ['unsubscribed', m.email_public_unsubscribed_short()]] as const).map(([s, label]) => ({ id: s, label, href: href({ status: s || null, cursor: null }) }))}
        current={data.status ?? ''}
        resolved
        label={m.email_list_filter_contacts()}
      />
      <form method="GET" class="ml-auto flex items-center gap-2" data-testid="contact-search">
        {#if data.status}<input type="hidden" name="status" value={data.status} />{/if}
        <SearchField name="q" value={data.q} placeholder={m.email_list_search_placeholder()} containerClass="w-56" aria-label={m.email_list_search_placeholder()} />
      </form>
    </div>

    {#if data.contacts.length === 0}
      <p class="mt-3 text-sm text-muted-foreground" data-testid="contacts-empty">
        {data.status || data.q ? m.email_list_no_contacts_status() : m.email_list_no_contacts()}
      </p>
    {:else}
      {#if data.email.isAdmin && picked.length > 0}
        <form
          method="POST"
          action="?/removeMany"
          class="mt-3 flex items-center gap-3 text-sm"
          use:enhance={({ cancel }) => {
            if (!confirm(m.email_list_remove_many_confirm({ count: picked.length }))) return cancel()
            return async ({ update }) => {
              await update()
              picked = []
            }
          }}
        >
          {#each picked as id (id)}<input type="hidden" name="ids" value={id} />{/each}
          <span>{m.email_list_picked({ count: picked.length })}</span>
          <Button type="submit" variant="outline" class="text-destructive" data-testid="contacts-remove-many">{m.email_list_remove_picked()}</Button>
        </form>
      {/if}
      {#if feedback('removeMany')?.ok}<p class="mt-2 text-sm" role="status">{m.email_list_removed_many({ count: feedback('removeMany')?.removed ?? 0 })}</p>{/if}
      {#if feedback('resend')?.ok}<p class="mt-2 text-sm" role="status" data-testid="contact-resent">{m.email_list_resent({ email: feedback('resend')?.email ?? '' })}</p>{/if}
      {#if errorOf('resend')}<ErrorNotice {...errorOf('resend')!} class="mt-2" />{/if}
      {#if errorOf('contact')}<ErrorNotice {...errorOf('contact')!} class="mt-2" />{/if}
      <ul class="mt-3 divide-y divide-border rounded-lg border border-border" data-testid="contacts">
        {#each data.contacts as c (c.id)}
          <li class="px-4 py-2.5 sm:px-5" data-testid={`contact-${c.email}`}>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              {#if data.email.isAdmin}
                <Checkbox
                  aria-label={m.email_list_pick({ email: c.email })}
                  checked={picked.includes(c.id)}
                  onCheckedChange={(on) => toggle(c.id, on)}
                />
              {/if}
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm">{c.email}</span>
                {#if c.name}<span class="block truncate text-xs text-muted-foreground">{c.name}</span>{/if}
              </span>
              <span class="text-xs text-muted-foreground" data-testid="contact-status"
                >{STATUS[c.status]?.() ?? c.status}{c.reason ? ` (${REASON[c.reason]?.() ?? c.reason})` : ''}{c.expired
                  ? ` · ${m.email_list_link_expired()}`
                  : ''} · {when(c.createdAt)}</span
              >
              {#if data.email.isAdmin}
                {#if c.status === 'pending' && l.doubleOptIn}
                  <form method="POST" action="?/resend" use:enhance>
                    <input type="hidden" name="id" value={c.id} />
                    <Button type="submit" variant="ghost" data-testid="contact-resend">{m.email_list_resend()}</Button>
                  </form>
                {/if}
                <form method="POST" action="?/remove" use:enhance>
                  <input type="hidden" name="id" value={c.id} />
                  <Button type="submit" variant="ghost">{m.coworkers_remove()}</Button>
                </form>
              {/if}
            </div>
            {#if data.email.isAdmin}
              <details class="mt-2">
                <summary class="cursor-pointer text-xs text-muted-foreground">{m.email_list_edit_contact()}</summary>
                <form method="POST" action="?/contact" class="mt-2 grid gap-2 sm:grid-cols-3" use:enhance={() => async ({ update }) => update({ reset: false })}>
                  <input type="hidden" name="id" value={c.id} />
                  <div class="grid gap-1">
                    <Label for={`e-${c.id}`}>{m.email_list_address()}</Label>
                    <Input id={`e-${c.id}`} name="email" type="email" value={c.email} required />
                  </div>
                  <div class="grid gap-1">
                    <Label for={`f-${c.id}`}>{m.email_first_name()}</Label>
                    <Input id={`f-${c.id}`} name="firstName" value={c.firstName ?? ''} />
                  </div>
                  <div class="grid gap-1">
                    <Label for={`l-${c.id}`}>{m.email_last_name()}</Label>
                    <Input id={`l-${c.id}`} name="lastName" value={c.lastName ?? ''} />
                  </div>
                  {#each [...new Set([...l.fields, ...Object.keys(c.properties)])] as f (f)}
                    <div class="grid gap-1">
                      <Label for={`p-${c.id}-${f}`}><code class="font-mono text-xs">{f}</code></Label>
                      <Input id={`p-${c.id}-${f}`} name={`prop:${f}`} value={c.properties[f] ?? ''} />
                    </div>
                  {/each}
                  <div class="flex flex-wrap items-center gap-2 sm:col-span-3">
                    <Button type="submit" variant="outline">{m.graph_save()}</Button>
                    {#if c.status === 'subscribed'}
                      <Button type="submit" variant="ghost" name="subscribed" value="false">{m.email_list_unsubscribe_contact()}</Button>
                    {:else}
                      <Button type="submit" variant="ghost" name="subscribed" value="true">{m.email_list_subscribe_contact()}</Button>
                    {/if}
                  </div>
                </form>
              </details>
            {/if}
          </li>
        {/each}
      </ul>
      <div class="mt-3 flex gap-3 text-sm">
        {#if data.cursor}<a class="underline underline-offset-4" href={href({ cursor: null })}>{m.email_list_first_page()}</a>{/if}
        {#if data.nextCursor}<a class="underline underline-offset-4" href={href({ cursor: data.nextCursor })} data-testid="contacts-next">{m.email_list_next_page()}</a>{/if}
      </div>
    {/if}
  </div>

  {#if data.email.isAdmin}
    <aside class="flex flex-col gap-6">
      <form method="POST" action="?/settings" class="grid gap-3 rounded-lg border border-border px-4 py-3" use:enhance={() => async ({ update }) => update({ reset: false })}>
        <Heading level={3}>{m.email_list_settings()}</Heading>
        <div class="grid grid-cols-[4rem_1fr] gap-2">
          <div class="grid gap-1.5">
            <Label for="list-emoji">{m.email_list_emoji()}</Label>
            <Input id="list-emoji" name="emoji" value={l.emoji ?? ''} maxlength={16} />
          </div>
          <div class="grid gap-1.5">
            <Label for="list-name">{m.coworkers_field_name()}</Label>
            <Input id="list-name" name="name" value={l.name} required />
          </div>
        </div>
        <div class="grid gap-1.5">
          <Label for="list-desc">{m.email_list_description_label()}</Label>
          <Input id="list-desc" name="description" value={l.description ?? ''} />
        </div>
        <div class="grid gap-1.5">
          <Label for="list-fields">{m.email_list_fields()}</Label>
          <Input id="list-fields" name="fields" value={l.fields.join(', ')} placeholder={m.email_list_fields_placeholder()} data-testid="list-fields" />
          <p class="text-xs text-muted-foreground">{m.email_list_fields_hint({ placeholder: '{{ name }}' })}</p>
        </div>
        <label class="flex items-start gap-2 text-sm">
          <Checkbox name="doubleOptIn" class="mt-0.5" checked={l.doubleOptIn} /> {m.email_list_doi_setting()}
        </label>
        <label class="flex items-start gap-2 text-sm">
          <Checkbox name="publicSignup" class="mt-0.5" checked={l.publicSignup} /> {m.email_list_public_signup()}
        </label>
        {#if l.publicSignup}
          <p class="flex items-center gap-1 text-xs text-muted-foreground">
            <code class="truncate font-mono">{data.signupUrl}</code><CopyButton value={data.signupUrl} label={m.email_list_copy_signup()} />
          </p>
        {/if}
        <Button type="submit" variant="outline">{m.email_list_save_settings()}</Button>
        {#if feedback('settings')?.ok}<p class="text-sm" role="status">{m.email_saved()}</p>{/if}
        {#if errorOf('settings')}<ErrorNotice {...errorOf('settings')!} />{/if}
      </form>

      <form method="POST" action="?/import" class="grid gap-2 rounded-lg border border-border px-4 py-3" use:enhance>
        <Heading level={3}>{m.email_import()}</Heading>
        <p class="text-xs text-muted-foreground">{m.email_list_import_hint_fields()}</p>
        <Textarea name="csv" rows={5} class="field-sizing-fixed font-mono" dictation={false} aria-label={m.email_import()} placeholder={m.email_list_import_placeholder()} />
        <Button type="submit" variant="outline">{m.email_import()}</Button>
        {#if feedback('import')?.ok}
          <p class="text-sm" role="status">
            {feedback('import')?.invalid?.length
              ? m.email_list_imported_skipped({
                  added: feedback('import')?.added ?? 0,
                  updated: feedback('import')?.updated ?? 0,
                  skipped: feedback('import')?.invalid?.join(', ') ?? '',
                })
              : m.email_list_imported({ added: feedback('import')?.added ?? 0, updated: feedback('import')?.updated ?? 0 })}
          </p>
        {/if}
      </form>

      <div class="flex flex-wrap gap-2">
        <form method="POST" action="?/duplicate" use:enhance>
          <Button type="submit" variant="outline" data-testid="list-duplicate">{m.email_list_duplicate()}</Button>
        </form>
        <form
          method="POST"
          action="?/delete"
          use:enhance={({ cancel }) => {
            if (!confirm(m.email_list_delete_confirm({ name: l.name }))) cancel()
          }}
        >
          <Button type="submit" variant="ghost" class="text-destructive">{m.email_list_delete()}</Button>
        </form>
      </div>
      {#if errorOf('duplicate')}<ErrorNotice {...errorOf('duplicate')!} />{/if}
    </aside>
  {/if}
</div>
