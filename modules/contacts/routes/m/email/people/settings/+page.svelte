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
  import { VISIBILITY_LABEL } from '../../../../../ui/labels'

  /**
   * Contacts settings: who sees a new contact by default. Your own choice wins
   * over the company's; with neither, new contacts are private.
   */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()

  const d = $derived(data.defaults)
  const companyLabel = $derived(VISIBILITY_LABEL[d.company ?? 'private']())
  const mineError = $derived(
    form && 'action' in form && form.action === 'mine' ? shownErrorOf(form) : null,
  )
  const companyError = $derived(
    form && 'action' in form && form.action === 'company' ? shownErrorOf(form) : null,
  )
  const savedFor = (action: string) => form && 'saved' in form && form.action === action
</script>

<svelte:head><title>{docTitle(m.contacts_settings_title(), m.contacts_title())}</title></svelte:head>

<a class="text-sm text-muted-foreground hover:text-foreground" href={resolve('/m/email/people')}
  >{m.contacts_back_to_all()}</a
>
<div class="mt-3">
  <SectionHeader
    title={m.contacts_settings_title()}
    description={m.contacts_settings_description()}
    testid="contacts-settings-header"
  />
</div>

<div class="mt-6 grid max-w-2xl gap-8">
  <form
    method="POST"
    action="?/mine"
    use:enhance
    class="grid gap-3"
    data-testid="contacts-default-mine"
  >
    <fieldset class="grid gap-2">
      <legend class="text-sm font-medium">{m.contacts_settings_mine_legend()}</legend>
      <label class="flex items-start gap-2 text-sm">
        <input type="radio" name="visibility" value="" class="mt-1" checked={d.person === null} />
        <span
          >{m.contacts_settings_follow_company()} <span class="text-muted-foreground">({companyLabel})</span
          ></span
        >
      </label>
      <label class="flex items-start gap-2 text-sm">
        <input
          type="radio"
          name="visibility"
          value="private"
          class="mt-1"
          checked={d.person === 'private'}
        />
        <span
          >{m.memory_private_label()} <span class="block text-xs text-muted-foreground"
            >{m.contacts_settings_private_hint()}</span
          ></span
        >
      </label>
      <label class="flex items-start gap-2 text-sm">
        <input
          type="radio"
          name="visibility"
          value="team"
          class="mt-1"
          checked={d.person === 'team'}
        />
        <span
          >{m.contacts_visibility_team()} <span class="block text-xs text-muted-foreground"
            >{m.contacts_team_hint()}</span
          ></span
        >
      </label>
    </fieldset>
    <p class="text-xs text-muted-foreground" data-testid="contacts-default-effective">
      {m.contacts_settings_effective()} <span class="font-medium text-foreground"
        >{VISIBILITY_LABEL[d.effective]()}</span
      >.
    </p>
    {#if mineError}<ErrorNotice {...mineError} />{/if}
    <div class="flex items-center gap-3">
      <Button type="submit" data-testid="contacts-default-mine-save">{m.graph_save()}</Button>
      {#if savedFor('mine')}<span class="text-xs text-muted-foreground" role="status">{m.notes_saved()}</span
        >{/if}
    </div>
  </form>

  {#if data.canSetCompany}
    <form
      method="POST"
      action="?/company"
      use:enhance
      class="grid gap-3 border-t border-border pt-6"
      data-testid="contacts-default-company"
    >
      <fieldset class="grid gap-2">
        <legend class="text-sm font-medium">{m.contacts_settings_company_legend()}</legend>
        <p class="text-xs text-muted-foreground">
          {m.contacts_settings_company_hint()}
        </p>
        <label class="flex items-center gap-2 text-sm">
          <input type="radio" name="visibility" value="private" checked={d.company !== 'team'} />
          {m.memory_private_label()}
        </label>
        <label class="flex items-center gap-2 text-sm">
          <input type="radio" name="visibility" value="team" checked={d.company === 'team'} />
          {m.contacts_visibility_team()}
        </label>
      </fieldset>
      {#if companyError}<ErrorNotice {...companyError} />{/if}
      <div class="flex items-center gap-3">
        <Button type="submit" variant="outline" data-testid="contacts-default-company-save"
          >{m.contacts_settings_save_company()}</Button
        >
        {#if savedFor('company')}<span class="text-xs text-muted-foreground" role="status"
            >{m.notes_saved()}</span
          >{/if}
      </div>
    </form>
  {/if}
</div>
