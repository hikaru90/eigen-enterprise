<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import MemberRow from '$lib/components/settings/member-row.svelte'
  import { shownErrorOf, type AgentReport } from '$lib/errors/agent-report'
  import { formerMemberLabel } from '$lib/members/former-member'
  import { m as msg } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import PlanCard from '$lib/components/settings/plan-card.svelte'
  import { formatEur } from '$lib/domains/contract'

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
  /** The owner's yes to the price of one more seat; asked again after every invite. */
  let seatAccepted = $state(false)
  /** Who is ticked in the "New group" form; cleared with the form once the group is there. */
  let newGroupMembers = $state<string[]>([])
</script>

<svelte:head>
  <title>{docTitle(msg.nav_company_members(), msg.nav_company())}</title>
</svelte:head>

<div>
  <header class="mb-8">
    <Heading level={2}>{msg.nav_company_members()}</Heading>
    <p class="mt-1 text-sm text-foreground/60">
      {msg.settings_members_intro({ company: data.companyName ?? msg.settings_members_your_company() })}
    </p>
  </header>

  <section class="mb-10 space-y-2" data-testid="members-roles">
    <Heading level={3}>{msg.settings_members_roles_title()}</Heading>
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
    <Heading level={3}>{msg.settings_members_people()}</Heading>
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
    <Heading level={3}>{msg.settings_members_open_join_title()}</Heading>
    <p class="text-muted-foreground text-xs">
      {#if data.openJoin}
        {msg.settings_members_open_join_on({ company: data.companyName ?? msg.settings_members_your_company() })}
      {:else}
        {msg.settings_members_open_join_off()}
      {/if}
    </p>
    <form method="post" action="?/setOpenJoin" use:enhance class="flex items-center gap-2">
      <input type="hidden" name="on" value={data.openJoin ? 'false' : 'true'} />
      <Button
        variant={data.openJoin ? 'secondary' : 'ghost'}
        type="submit"
        role="switch"
        aria-checked={data.openJoin}
        data-testid="open-join-toggle"
        >{data.openJoin ? msg.settings_members_open_join_turn_off() : msg.settings_members_open_join_turn_on()}</Button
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
      <Heading level={3}>{msg.settings_members_privacy_title()}</Heading>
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

  {#if data.plan}<PlanCard plan={data.plan} {isOwner} onupgrade={chooseUpgrade} />
    {@const b = feedback('billing')}
    {#if b?.error}<ErrorNotice class="text-xs" testid="billing-feedback" error={b.text} agent={b.agent} attempted="Opening payment and invoices" />{/if}
  {/if}

  <section class="mt-10 space-y-3" data-testid="members-invite">
    <Heading level={3}>{msg.settings_members_invite_title()}</Heading>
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
    <form method="post" action="?/invite" use:enhance onreset={() => (seatAccepted = false)} class="flex flex-wrap items-end gap-2">
      <div class="min-w-0 flex-1 space-y-1">
        <label class="text-xs" for="invite-email">{msg.settings_members_email()}</label>
        <Input
          id="invite-email"
          type="email"
          name="email"
          required
        />
      </div>
      <div class="space-y-1">
        <label class="text-xs" for="invite-role">{msg.settings_members_role()}</label>
        <NativeSelect id="invite-role" name="role">
          <option value="member">{msg.settings_members_role_member()}</option>
          <option value="admin">{msg.settings_members_role_admin()}</option>
        </NativeSelect>
      </div>
      {#if needsUpgrade && next}
        <label class="relative flex w-full items-start gap-2 text-xs">
          <Checkbox name="acceptSeatCents" value={String(next.seatCents)} bind:checked={seatAccepted} required data-testid="plan-accept" />
          <span>{msg.settings_plan_accept({ price: formatEur(next.seatCents) })}</span>
        </label>
      {/if}
      <Button
        type="submit"
        >{needsUpgrade ? msg.settings_plan_upgrade_invite() : msg.settings_members_create_invite()}</Button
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
        <div class="flex items-center gap-2">
          <Input
            readonly
            value={url}
            aria-label={msg.settings_members_invite_link()}
            data-testid="invite-link-url"
            class="flex-1 font-mono"
            onfocus={(e) => e.currentTarget.select()}
          />
          <Button
            variant="outline"
            type="button"
            onclick={() => copyInvite(url)}
            data-testid="invite-link-copy">{copied ? msg.settings_members_copied() : msg.settings_members_copy_link()}</Button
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
      <Heading level={3} class="text-muted-foreground pt-2">{msg.settings_members_pending()}</Heading>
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
    <Heading level={3}>{msg.settings_members_groups()}</Heading>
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
              <!-- No form reset after saving: the fields stay on what was saved. -->
              <form
                method="post"
                action="?/updateGroup"
                use:enhance={() =>
                  async ({ update }) => {
                    await update({ reset: false })
                  }}
                class="mt-3 space-y-2"
              >
                <input type="hidden" name="groupId" value={g.id} />
                <label class="block text-xs" for="group-name-{g.id}">{msg.settings_members_name()}</label>
                <Input
                  id="group-name-{g.id}"
                  name="name"
                  value={g.name}
                  required
                  maxlength={80}
                />
                <label class="block text-xs" for="group-desc-{g.id}">{msg.settings_members_description()}</label>
                <Input
                  id="group-desc-{g.id}"
                  name="description"
                  value={g.description}
                  maxlength={500}
                />
                <fieldset class="space-y-1">
                  <legend class="text-xs">{msg.settings_members_members()}</legend>
                  {#each data.members as m (m.id)}
                    <label class="flex items-center gap-2 text-xs">
                      <Checkbox name="memberIds" value={m.id} checked={g.memberIds.includes(m.id)} />
                      {m.name || m.email}
                    </label>
                  {/each}
                </fieldset>
                <div class="flex gap-2">
                  <Button
                    type="submit"
                    >{msg.settings_members_save_group()}</Button
                  >
                </div>
              </form>
              <form method="post" action="?/deleteGroup" use:enhance class="mt-2">
                <input type="hidden" name="groupId" value={g.id} />
                <Button variant="link" type="submit" class="h-auto px-0 font-normal text-red-700 dark:text-destructive"
                  >{msg.settings_members_delete_group()}</Button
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
      onreset={() => (newGroupMembers = [])}
      class="space-y-2 border border-border p-3"
      data-testid="group-create"
    >
      <p class="text-xs font-medium">{msg.settings_members_new_group()}</p>
      <div class="flex flex-wrap gap-2">
        <div class="min-w-0 flex-1 space-y-1">
          <label class="text-xs" for="new-group-name">{msg.settings_members_name()}</label>
          <Input
            id="new-group-name"
            name="name"
            required
            maxlength={80}
            placeholder={msg.settings_members_group_placeholder()}
          />
        </div>
        <div class="min-w-0 flex-[2] space-y-1">
          <label class="text-xs" for="new-group-desc">{msg.settings_members_description_optional()}</label>
          <Input
            id="new-group-desc"
            name="description"
            maxlength={500}
          />
        </div>
      </div>
      <fieldset class="space-y-1">
        <legend class="text-xs">{msg.settings_members_members()}</legend>
        {#each data.members as m (m.id)}
          <label class="flex items-center gap-2 text-xs">
            <Checkbox
              name="memberIds"
              value={m.id}
              bind:checked={
                () => newGroupMembers.includes(m.id),
                (on) => (newGroupMembers = on ? [...newGroupMembers, m.id] : newGroupMembers.filter((id) => id !== m.id))
              }
            />
            {m.name || m.email}
          </label>
        {/each}
      </fieldset>
      <Button
        type="submit"
        >{msg.settings_members_create_group()}</Button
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
