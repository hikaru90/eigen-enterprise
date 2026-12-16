<script lang="ts">
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import MemberRow from '$lib/components/settings/member-row.svelte'
  import { shownErrorOf, type AgentReport } from '$lib/errors/agent-report'
  import { UI_LOCALE_OPTIONS } from '$lib/i18n/ui-locale'
  import { formerMemberLabel } from '$lib/members/former-member'
  import { m as msg } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import PlanCard from '$lib/components/settings/plan-card.svelte'
  import { formatEur } from '$lib/domains/contract'
  import DictationField from '$lib/voice/dictation-field.svelte'

  /**
   * Settings → Members: who belongs to the company, their roles (explained in
   * plain words), invites by link, and groups (Sales, Dev …) that folders and
   * channels are shared with.
   */
  let { data, form }: PageProps = $props()

  const nameOf = (id: string) => {
    const m = data.members.find((x) => x.id === id)
    return m ? m.name || m.email : formerMemberLabel()
  }

  const invited = $derived(
    form && form.action === 'invite' && 'inviteUrl' in form
      ? (form as unknown as { inviteUrl: string; inviteEmail: string; emailed: boolean })
      : null,
  )

  let copied = $state(false)
  let copyError = $state<string | null>(null)
  async function copyInvite(url: string) {
    copyError = null
    try {
      await navigator.clipboard.writeText(url)
    } catch (err) {
      // The browser refused (no permission, the tab not focused): say so, the link is in the field.
      copyError = msg.settings_members_copy_failed({ reason: err instanceof Error ? err.message : String(err) })
      return
    }
    copied = true
    setTimeout(() => (copied = false), 2000)
  }

  /** The plan is full: the next person needs the owner's yes to the price. */
  const next = $derived(data.plan?.nextPerson ?? null)
  const isOwner = $derived(data.me.role === 'owner')
  /** The owner chose "Upgrade to Professional" before the plan is full (wish cb1be164): the invite asks the same yes. */
  let upgradeChosen = $state(false)
  const needsUpgrade = $derived(next?.needsUpgrade === true || (isOwner && upgradeChosen))

  function chooseUpgrade() {
    upgradeChosen = true
    const email = document.getElementById('invite-email')
    email?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    email?.focus({ preventScroll: true })
  }

  const roleLabel = (role: string) =>
    role === 'owner'
      ? msg.settings_members_role_owner()
      : role === 'admin'
        ? msg.settings_members_role_admin()
        : msg.settings_members_role_member()
  const feedback = (
    action: string,
  ):
    | { error: true; text: string; agent: AgentReport | null }
    | { error: false; text: string }
    | null => {
    if (!form || form.action !== action) return null
    const shown = shownErrorOf(form)
    return shown
      ? { error: true, text: shown.error, agent: shown.agent }
      : { error: false, text: msg.settings_members_done() }
  }
  /** The groups' name and description fields (by id; 'new' = the create form), for dictation. */
  const groupEls = $state<Record<string, HTMLInputElement>>({})
</script>

<svelte:head>
  <title>{docTitle(msg.nav_company_members(), msg.nav_company())}</title>
</svelte:head>

<div>
  <header class="mb-8">
    <h2 class="text-base font-semibold tracking-tight">{msg.nav_company_members()}</h2>
    <p class="mt-1 text-sm text-foreground/60">
      {msg.settings_members_intro({ company: data.companyName ?? msg.settings_members_your_company() })}
    </p>
  </header>

  <section class="mb-10 space-y-2" data-testid="members-roles">
    <h3 class="text-sm font-semibold">{msg.settings_members_roles_title()}</h3>
    <dl class="space-y-2 text-xs">
      <div>
        <dt class="font-medium">{msg.settings_members_role_owner()}</dt>
        <dd class="text-muted-foreground">
          {msg.settings_members_role_owner_body()}
        </dd>
      </div>
      <div>
        <dt class="font-medium">{msg.settings_members_role_admin()}</dt>
        <dd class="text-muted-foreground">
          {msg.settings_members_role_admin_body()}
        </dd>
      </div>
      <div>
        <dt class="font-medium">{msg.settings_members_role_member()}</dt>
        <dd class="text-muted-foreground">
          {msg.settings_members_role_member_body()}
        </dd>
      </div>
    </dl>
  </section>

  <section class="space-y-3" data-testid="members-list">
    <h3 class="text-sm font-semibold">{msg.settings_members_people()}</h3>
    <ul class="divide-y divide-border border border-border">
      {#each data.members as m (m.id)}
        <MemberRow member={m} meId={data.me.id} />
      {/each}
    </ul>
    {#each ['setRole', 'remove'] as a (a)}
      {@const f = feedback(a)}
      {#if f?.error}
        <ErrorNotice
          class="text-xs"
          error={f.text}
          agent={f.agent}
          attempted="Changing or removing a member"
        />
      {:else if f}<p class="text-xs text-muted-foreground">
          {f.text}
        </p>{/if}
    {/each}
  </section>

  <section class="mt-10 space-y-3" data-testid="members-open-join">
    <h3 class="text-sm font-semibold">{msg.settings_members_open_join_title()}</h3>
    <p class="text-muted-foreground text-xs">
      {#if data.openJoin}
        {msg.settings_members_open_join_on({ company: data.companyName ?? msg.settings_members_your_company() })}
      {:else}
        {msg.settings_members_open_join_off()}
      {/if}
    </p>
    <form method="post" action="?/setOpenJoin" use:enhance class="flex items-center gap-2">
      <input type="hidden" name="on" value={data.openJoin ? 'false' : 'true'} />
      <button
        type="submit"
        role="switch"
        aria-checked={data.openJoin}
        data-testid="open-join-toggle"
        class="border border-border px-3 py-1 text-xs hover:border-primary"
        >{data.openJoin ? msg.settings_members_open_join_turn_off() : msg.settings_members_open_join_turn_on()}</button
      >
    </form>
    {#if feedback('setOpenJoin')?.error}
      {@const f = feedback('setOpenJoin')}
      {#if f?.error}
        <ErrorNotice
          class="text-xs"
          error={f.text}
          agent={f.agent}
          attempted="Switching open join"
        />
      {/if}
    {/if}
  </section>

  {#if data.privacy.on}
    <!-- Read-only (phase-privacy-mode.md P1): owner and admins switch it with settings.privacy_mode_set. -->
    <section class="mt-10 space-y-2" data-testid="members-privacy-mode">
      <h3 class="text-sm font-semibold">{msg.settings_members_privacy_title()}</h3>
      <p class="text-muted-foreground text-xs">{msg.settings_members_privacy_on()}</p>
      <p class="text-xs" data-testid="members-privacy-shown">
        {#if data.privacy.shownPeople.length > 0}
          {msg.settings_members_privacy_shown({
            people: data.privacy.shownPeople.map((p) => (p.name ? `${p.name} (${p.email})` : p.email)).join(', '),
          })}
        {:else}
          {msg.settings_members_privacy_shown_none()}
        {/if}
      </p>
      <p class="text-muted-foreground text-xs">{msg.settings_members_privacy_how()}</p>
    </section>
  {/if}

  <section class="mt-10 space-y-3" data-testid="members-company-language">
    <h3 class="text-sm font-semibold">{msg.company_language_title()}</h3>
    <p class="text-muted-foreground text-xs">{msg.company_language_help()}</p>
    <form method="post" action="?/setCompanyLanguage" use:enhance class="flex items-center gap-2">
      <select
        name="locale"
        aria-label={msg.company_language_title()}
        class="border border-border bg-background px-2 py-1 text-xs"
        data-testid="company-language-select"
        value={data.companyLanguage ?? 'en'}
      >
        {#each UI_LOCALE_OPTIONS as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
      <button
        type="submit"
        data-testid="company-language-save"
        class="border border-border px-3 py-1 text-xs hover:border-primary"
        >{msg.company_language_save()}</button
      >
    </form>
    {#if feedback('setCompanyLanguage')?.error}
      {@const f = feedback('setCompanyLanguage')}
      {#if f?.error}
        <ErrorNotice
          class="text-xs"
          error={f.text}
          agent={f.agent}
          attempted="Setting the company language"
        />
      {/if}
    {/if}
  </section>

  {#if data.plan}<PlanCard plan={data.plan} {isOwner} onupgrade={chooseUpgrade} />
    {@const b = feedback('billing')}
    {#if b?.error}<ErrorNotice class="text-xs" testid="billing-feedback" error={b.text} agent={b.agent} attempted="Opening payment and invoices" />{/if}
  {/if}

  <section class="mt-10 space-y-3" data-testid="members-invite">
    <h3 class="text-sm font-semibold">{msg.settings_members_invite_title()}</h3>
    <p class="text-muted-foreground text-xs">
      {msg.settings_members_invite_body()}
    </p>
    {#if needsUpgrade && next}
      <p class="border border-border p-3 text-xs" data-testid="plan-upgrade">
        {isOwner
          ? msg.settings_plan_upgrade_body({ max: data.plan?.people.max ?? 0, price: formatEur(next.seatCents) })
          : msg.settings_plan_ask_owner({ max: data.plan?.people.max ?? 0 })}
      </p>
    {:else if next && data.plan && data.plan.people.used + data.plan.people.invited >= 2}
      <p class="text-xs" data-testid="plan-next-price">{msg.settings_plan_next_price({ price: formatEur(next.seatCents) })}</p>
    {/if}
    {#if !needsUpgrade || isOwner}
    <form method="post" action="?/invite" use:enhance class="flex flex-wrap items-end gap-2">
      <div class="min-w-0 flex-1 space-y-1">
        <label class="text-xs" for="invite-email">{msg.settings_members_email()}</label>
        <input
          id="invite-email"
          type="email"
          name="email"
          required
          class="border-input bg-card h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>
      <div class="space-y-1">
        <label class="text-xs" for="invite-role">{msg.settings_members_role()}</label>
        <select id="invite-role" name="role" class="border-input bg-card h-9 border px-2 text-xs">
          <option value="member">{msg.settings_members_role_member()}</option>
          <option value="admin">{msg.settings_members_role_admin()}</option>
        </select>
      </div>
      {#if needsUpgrade && next}
        <label class="flex w-full items-start gap-2 text-xs">
          <input type="checkbox" name="acceptSeatCents" value={next.seatCents} required class="mt-0.5" data-testid="plan-accept" />
          <span>{msg.settings_plan_accept({ price: formatEur(next.seatCents) })}</span>
        </label>
      {/if}
      <button
        type="submit"
        class="h-9 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >{needsUpgrade ? msg.settings_plan_upgrade_invite() : msg.settings_members_create_invite()}</button
      >
    </form>
    {/if}
    {#if invited}
      {@const url = invited.inviteUrl}
      <div class="space-y-2 border border-border p-3" data-testid="invite-link">
        <p class="text-xs">
          {msg.settings_members_invite_send_before()} <strong>{invited.inviteEmail}</strong>
          {msg.settings_members_invite_send_after()}
          {#if invited.emailed}{msg.settings_members_invite_emailed()}{/if}
        </p>
        <div class="flex gap-2">
          <input
            readonly
            value={url}
            aria-label={msg.settings_members_invite_link()}
            data-testid="invite-link-url"
            class="border-input bg-card h-9 min-w-0 flex-1 border px-2.5 font-mono text-xs"
            onfocus={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            class="h-9 border border-border px-3 text-xs hover:border-primary"
            onclick={() => copyInvite(url)}
            data-testid="invite-link-copy">{copied ? msg.settings_members_copied() : msg.settings_members_copy_link()}</button
          >
        </div>
        {#if copyError}
          <p
            class="mt-1 text-xs text-destructive"
            role="alert"
            data-testid="invite-link-copy-error"
          >
            {copyError}
          </p>
        {/if}
      </div>
    {:else if feedback('invite')?.error}
      {@const f = feedback('invite')}
      {#if f?.error}
        <ErrorNotice
          class="text-xs"
          testid="invite-feedback"
          error={f.text}
          agent={f.agent}
          attempted="Inviting someone"
        />
      {/if}
    {/if}
    {#if data.invites.length > 0}
      <h3 class="text-muted-foreground pt-2 text-xs font-medium">{msg.settings_members_pending()}</h3>
      <ul class="space-y-1" data-testid="members-pending">
        {#each data.invites as i (i.id)}
          <li class="text-xs">
            {msg.settings_members_pending_row({ email: i.email, role: roleLabel(i.role), date: new Date(i.expiresAt).toLocaleDateString() })}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="mt-10 space-y-3" data-testid="members-groups">
    <h3 class="text-sm font-semibold">{msg.settings_members_groups()}</h3>
    <p class="text-muted-foreground text-xs">
      {msg.settings_members_groups_body()}
    </p>
    {#if data.groups.length > 0}
      <ul class="divide-y divide-border border border-border">
        {#each data.groups as g (g.id)}
          <li class="p-3" data-testid="group-row">
            <details>
              <summary class="flex cursor-pointer flex-wrap items-baseline justify-between gap-2">
                <span class="text-xs font-medium" data-testid="group-name">{g.name}</span>
                <span class="text-muted-foreground text-xs" data-testid="group-members">
                  {g.memberIds.length === 0 ? msg.settings_members_group_no_members() : g.memberIds.map(nameOf).join(', ')}
                </span>
              </summary>
              {#if g.description}<p class="text-muted-foreground mt-1 text-xs">
                  {g.description}
                </p>{/if}
              <form method="post" action="?/updateGroup" use:enhance class="mt-3 space-y-2">
                <input type="hidden" name="groupId" value={g.id} />
                <label class="block text-xs" for="group-name-{g.id}">{msg.settings_members_name()}</label>
                <DictationField
                  field={groupEls[`name-${g.id}`] ?? null}
                  kind="input"
                  testid="group-name-{g.id}-voice"
                >
                  <input
                    bind:this={groupEls[`name-${g.id}`]}
                    id="group-name-{g.id}"
                    name="name"
                    value={g.name}
                    required
                    maxlength="80"
                    class="border-input bg-card h-8 w-full border pr-9 pl-2 text-xs"
                  />
                </DictationField>
                <label class="block text-xs" for="group-desc-{g.id}">{msg.settings_members_description()}</label>
                <DictationField
                  field={groupEls[`desc-${g.id}`] ?? null}
                  kind="input"
                  testid="group-desc-{g.id}-voice"
                >
                  <input
                    bind:this={groupEls[`desc-${g.id}`]}
                    id="group-desc-{g.id}"
                    name="description"
                    value={g.description}
                    maxlength="500"
                    class="border-input bg-card h-8 w-full border pr-9 pl-2 text-xs"
                  />
                </DictationField>
                <fieldset class="space-y-1">
                  <legend class="text-xs">{msg.settings_members_members()}</legend>
                  {#each data.members as m (m.id)}
                    <label class="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        name="memberIds"
                        value={m.id}
                        checked={g.memberIds.includes(m.id)}
                      />
                      {m.name || m.email}
                    </label>
                  {/each}
                </fieldset>
                <div class="flex gap-2">
                  <button
                    type="submit"
                    class="h-8 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                    >{msg.settings_members_save_group()}</button
                  >
                </div>
              </form>
              <form method="post" action="?/deleteGroup" use:enhance class="mt-2">
                <input type="hidden" name="groupId" value={g.id} />
                <button type="submit" class="text-xs text-red-700 dark:text-destructive hover:underline"
                  >{msg.settings_members_delete_group()}</button
                >
              </form>
            </details>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-muted-foreground text-xs" data-testid="groups-empty">{msg.settings_members_groups_empty()}</p>
    {/if}

    <form
      method="post"
      action="?/createGroup"
      use:enhance
      class="space-y-2 border border-border p-3"
      data-testid="group-create"
    >
      <p class="text-xs font-medium">{msg.settings_members_new_group()}</p>
      <div class="flex flex-wrap gap-2">
        <div class="min-w-0 flex-1 space-y-1">
          <label class="text-xs" for="new-group-name">{msg.settings_members_name()}</label>
          <DictationField
            field={groupEls['name-new'] ?? null}
            kind="input"
            testid="new-group-name-voice"
          >
            <input
              bind:this={groupEls['name-new']}
              id="new-group-name"
              name="name"
              required
              maxlength="80"
              placeholder={msg.settings_members_group_placeholder()}
              class="border-input bg-card h-9 w-full border pr-9 pl-2.5 text-xs"
            />
          </DictationField>
        </div>
        <div class="min-w-0 flex-[2] space-y-1">
          <label class="text-xs" for="new-group-desc">{msg.settings_members_description_optional()}</label>
          <DictationField
            field={groupEls['desc-new'] ?? null}
            kind="input"
            testid="new-group-desc-voice"
          >
            <input
              bind:this={groupEls['desc-new']}
              id="new-group-desc"
              name="description"
              maxlength="500"
              class="border-input bg-card h-9 w-full border pr-9 pl-2.5 text-xs"
            />
          </DictationField>
        </div>
      </div>
      <fieldset class="space-y-1">
        <legend class="text-xs">{msg.settings_members_members()}</legend>
        {#each data.members as m (m.id)}
          <label class="flex items-center gap-2 text-xs">
            <input type="checkbox" name="memberIds" value={m.id} />
            {m.name || m.email}
          </label>
        {/each}
      </fieldset>
      <button
        type="submit"
        class="h-9 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >{msg.settings_members_create_group()}</button
      >
    </form>
    {#each ['createGroup', 'updateGroup', 'deleteGroup'] as a (a)}
      {@const f = feedback(a)}
      {#if f?.error}
        <ErrorNotice
          class="text-xs"
          testid="group-feedback"
          error={f.text}
          agent={f.agent}
          attempted="Creating, changing or deleting a group"
        />
      {:else if f}<p class="text-xs text-muted-foreground" data-testid="group-feedback">
          {f.text}
        </p>{/if}
    {/each}
  </section>
</div>
