<script lang="ts">
  import type { load, actions } from './+page.server'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import ChannelLinks from '../../../../../ui/channel-links.svelte'
  import ContactForm from '../../../../../ui/contact-form.svelte'
  import ContactHistory from '../../../../../ui/contact-history.svelte'
  import { relativeDays, visibilityText } from '../../../../../ui/labels'
  import LogContactForm from '../../../../../ui/log-contact-form.svelte'

  /** /m/email/people/[id]: one person — who can see them, log a contact, their history, edit, share, delete. */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()
  const c = $derived(data.contact)
  const errorFor = (action: string) =>
    form && 'error' in form && form.action === action ? form.error : null
  /** The action's refusal with its agent report ("Copy agent instructions"). */
  const shownFor = (action: string) =>
    form && 'action' in form && form.action === action ? shownErrorOf(form) : null
  const shareError = $derived(shownFor('share'))
  const deleteError = $derived(shownFor('delete'))
  const saved = $derived(form && !('error' in form) && form.action === 'save')
  const days = (day: string) =>
    Math.round(
      (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${data.today}T00:00:00Z`)) / 86_400_000,
    )
</script>

<svelte:head><title>{docTitle(c.name, m.contacts_title())}</title></svelte:head>

<a class="text-sm text-muted-foreground hover:text-foreground" href={resolve('/m/email/people')}
  >{m.contacts_back_to_all()}</a
>
<div class="mt-3">
  <SectionHeader
    title={c.name}
    description={[c.title, c.organisation].filter(Boolean).join(' · ') || null}
  >
    {#snippet actions()}
      <!-- Contribute 830cd748: edit and delete are reachable from the top, not only at the bottom. -->
      <Button variant="outline" size="sm" href="#details" data-testid="contact-edit-jump">{m.graph_edit()}</Button>
      {#if c.canManage}
        <Button variant="outline" size="sm" href="#delete" data-testid="contact-delete-jump"
          >{m.graph_delete()}</Button
        >
      {/if}
    {/snippet}
  </SectionHeader>
</div>

<div class="mt-5 grid max-w-2xl gap-4">
  <aside
    role="note"
    aria-label={m.contacts_who_can_see_this()}
    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm"
    data-testid="contact-visibility"
  >
    <p>
      {visibilityText(c)}
      {#if !c.own}<span class="block text-xs text-muted-foreground"
          >{m.contacts_added_by({ name: c.createdByName })}</span
        >{/if}
    </p>
    {#if c.canManage}
      <div class="flex flex-wrap gap-2">
        {#if !c.shared}
          <form method="POST" action="?/share" use:enhance>
            <input type="hidden" name="shared" value="true" />
            <Button type="submit" variant="outline" size="sm" data-testid="contact-share-toggle"
              >{m.contacts_share_with_team()}</Button
            >
          </form>
        {/if}
        {#if c.shared || c.sharedWith.length > 0}
          <form method="POST" action="?/share" use:enhance>
            <input type="hidden" name="shared" value="false" />
            <Button type="submit" variant="outline" size="sm" data-testid="contact-make-private"
              >{m.contacts_make_private()}</Button
            >
          </form>
        {/if}
      </div>
    {/if}
    {#if shareError}<ErrorNotice {...shareError} class="w-full" />{/if}
  </aside>

  <ChannelLinks channels={c.channels} />

  <dl class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]" data-testid="contact-summary">
    {#if c.tags.length > 0}
      <dt class="text-muted-foreground">{m.questions_tags_label()}</dt>
      <dd class="flex flex-wrap gap-1.5">
        {#each c.tags as tag (tag)}<span
            class="rounded-full border border-border px-2 py-0.5 text-xs">{tag}</span
          >{/each}
      </dd>
    {/if}
    {#if c.whyRelevant}
      <dt class="text-muted-foreground">{m.contacts_field_why_relevant()}</dt>
      <dd class="whitespace-pre-line">{c.whyRelevant}</dd>
    {/if}
    {#if c.metHow}
      <dt class="text-muted-foreground">{m.contacts_where_you_met()}</dt>
      <dd class="whitespace-pre-line">{c.metHow}</dd>
    {/if}
    <dt class="text-muted-foreground">{m.contacts_field_last_contacted()}</dt>
    <dd>
      {c.lastContactedOn
        ? `${c.lastContactedOn} (${relativeDays(days(c.lastContactedOn))})`
        : m.contacts_not_logged_yet()}
    </dd>
    <dt class="text-muted-foreground">{m.contacts_field_next_follow_up()}</dt>
    <dd data-testid="contact-next">
      {#if c.nextFollowUpOn}
        {c.nextFollowUpOn} ({relativeDays(days(c.nextFollowUpOn))}){#if c.nextStep}: {c.nextStep}{/if}
      {:else}
        {m.contacts_none_set()}
      {/if}
    </dd>
  </dl>
</div>

<SectionHeader
  title={m.contacts_log_title()}
  description={m.contacts_log_description()}
/>
<div class="mt-3 max-w-2xl">
  {#key c.updatedAt}
    <LogContactForm
      contactId={c.id}
      name={c.name}
      today={data.today}
      error={errorFor('log')}
      agent={shownFor('log')?.agent ?? null}
    />
  {/key}
</div>

<SectionHeader
  title={m.contacts_history_title()}
  description={m.contacts_history_description()}
  testid="contact-history-section"
/>
<div class="mt-3 max-w-2xl">
  <ContactHistory
    items={data.history}
    today={data.today}
    hasEmail={c.channels.some((ch) => ch.type === 'email')}
  />
</div>

<div id="details" class="scroll-mt-4"></div>
<SectionHeader title={m.contacts_details_title()} testid="contact-edit-section" />
<div class="mt-3">
  <!-- Re-rendered from what is stored after every change (a failed save keeps what you typed). -->
  {#key c.updatedAt}
    <ContactForm
      contact={c}
      suggestedTags={data.tags}
      action="?/save"
      submitLabel={m.graph_save()}
      error={errorFor('save')}
      agent={shownFor('save')?.agent ?? null}
    />
  {/key}
  {#if saved}<p class="mt-2 text-sm text-muted-foreground" role="status">{m.notes_saved()}</p>{/if}
</div>

{#if c.canManage}
  <div id="delete" class="scroll-mt-4"></div>
  <SectionHeader
    title={m.graph_delete()}
    description={m.contacts_delete_description()}
  />
  <form
    method="POST"
    action="?/delete"
    class="mt-3"
    use:enhance={({ cancel }) => {
      if (!confirm(m.contacts_delete_confirm({ name: c.name }))) cancel()
    }}
  >
    <Button type="submit" variant="destructive" data-testid="contact-delete">{m.contacts_delete_contact()}</Button>
    {#if deleteError}<ErrorNotice {...deleteError} class="mt-2" />{/if}
  </form>
{/if}
