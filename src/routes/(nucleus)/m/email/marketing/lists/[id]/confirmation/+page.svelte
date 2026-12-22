<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const l = $derived(data.list)
  const feedback = (action: string) => (form && form.action === action ? (form as { ok?: boolean; error?: string }) : null)
  const saveError = $derived(shownErrorOf(feedback('save')))
  const designError = $derived(shownErrorOf(feedback('design')))
</script>

<svelte:head><title>{docTitle(m.email_list_confirmation_mail(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8 max-w-2xl">
  <a class="type-body text-muted-foreground hover:text-foreground" href={resolve(`/m/email/marketing/lists/${l.id}`)}>← {l.name}</a>
  <Heading level={2} class="mt-2">{m.email_list_confirmation_mail()}</Heading>
  <p class="mt-1 text-sm text-muted-foreground">{m.email_list_confirmation_intro()}</p>
  {#if !l.doubleOptIn}
    <p class="mt-2 text-sm text-destructive" data-testid="confirmation-off">{m.email_list_confirmation_off()}</p>
  {/if}

  <form method="POST" action="?/save" class="mt-6 grid gap-4" use:enhance={() => async ({ update }) => update({ reset: false })} data-testid="confirmation-form">
    <div class="grid gap-1.5">
      <Label for="doi-from">{m.email_flow_sender()}</Label>
      <NativeSelect id="doi-from" name="from" containerClass="w-full" value={l.from ?? ''} disabled={!data.email.isAdmin}>
        <option value="">{m.email_flow_default_sender()}</option>
        {#each data.senders as s (s.address)}<option value={s.address}>{s.address}</option>{/each}
      </NativeSelect>
    </div>
    <div class="grid gap-1.5">
      <Label for="doi-subject">{m.email_list_confirmation_subject()}</Label>
      <Input id="doi-subject" name="subject" value={l.subject ?? ''} placeholder={m.email_list_confirmation_subject_placeholder({ list: l.name })} disabled={!data.email.isAdmin} />
    </div>
    <div class="grid gap-1.5">
      <Label for="doi-template">{m.email_list_confirmation_template()}</Label>
      <NativeSelect id="doi-template" name="templateId" containerClass="w-full" value={l.templateId ?? ''} disabled={!data.email.isAdmin}>
        <option value="">{m.email_list_confirmation_builtin()}</option>
        {#each data.templates as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
      </NativeSelect>
      <p class="text-xs text-muted-foreground">{m.email_list_confirmation_template_hint({ placeholder: '{{ confirm_url }}' })}</p>
      {#if l.templateId}
        <a class="text-xs underline underline-offset-4" href={resolve(`/m/email/marketing/emails/${l.templateId}`)}>{m.email_list_confirmation_open_builder()}</a>
      {/if}
    </div>
    {#if data.email.isAdmin}
      <div class="flex items-center gap-2">
        <Button type="submit">{m.graph_save()}</Button>
        {#if feedback('save')?.ok}<span class="text-sm" role="status">{m.email_saved()}</span>{/if}
      </div>
    {/if}
    {#if saveError}<ErrorNotice {...saveError} />{/if}
  </form>

  {#if data.email.isAdmin}
    <form method="POST" action="?/design" class="mt-8 rounded-lg border border-border px-4 py-3" use:enhance>
      <Heading level={3}>{m.email_list_confirmation_design_title()}</Heading>
      <p class="mt-1 text-sm text-muted-foreground">{m.email_list_confirmation_design_hint()}</p>
      <Button type="submit" variant="outline" class="mt-3" data-testid="confirmation-design">{m.email_list_confirmation_design()}</Button>
      {#if designError}<ErrorNotice {...designError} class="mt-2" />{/if}
    </form>
  {/if}
</div>
