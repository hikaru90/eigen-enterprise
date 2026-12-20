<script lang="ts">
  import { enhance } from '$app/forms'
  import SettingsField from '$lib/components/settings/settings-field.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Settings → Account: the person's backup email (Contribute 979cad5c) — why
   * it matters, add an address (a code is mailed to it), confirm it with that
   * code, change or remove it. Posts the settings page's ?/backupSet,
   * ?/backupVerify, ?/backupRemove (members.*_my_backup_email).
   */
  let {
    backup,
    error = null,
  }: {
    backup: { email: string; verified: boolean } | null
    /** The last step's refusal (wrong code, too soon …). */
    error?: string | null
  } = $props()

  /** "Use another address" opens the add form over a confirmed one. */
  let changing = $state(false)
</script>

<SettingsField label={m.backup_email_title()} optional testid="settings-backup-email">
  {#snippet help()}<span data-testid="backup-email-why">{m.backup_email_why()}</span>{/snippet}
  <div class="space-y-3">

  {#if backup && !backup.verified}
    <p class="text-sm" role="status" data-testid="backup-email-pending">
      {m.backup_email_pending({ email: backup.email })}
    </p>
    <form method="post" action="?/backupVerify" use:enhance class="flex flex-wrap items-end gap-2">
      <label class="block space-y-1.5">
        <span class="text-xs font-medium">{m.backup_email_code_label()}</span>
        <Input
          name="code"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength={6}
          class="w-32"
          data-testid="backup-email-code"
        />
      </label>
      <Button type="submit" size="sm" data-testid="backup-email-confirm">{m.backup_email_confirm()}</Button>
    </form>
    <form method="post" action="?/backupSet" use:enhance>
      <input type="hidden" name="email" value={backup.email} />
      <button type="submit" class="text-xs text-muted-foreground underline-offset-2 hover:underline"
        >{m.backup_email_resend()}</button
      >
    </form>
  {:else if backup && !changing}
    <p class="text-sm" data-testid="backup-email-verified">{m.backup_email_verified({ email: backup.email })}</p>
  {:else if !backup}
    <p class="sr-only">{m.backup_email_none()}</p>
  {/if}

  {#if !backup || changing}
    <form
      method="post"
      action="?/backupSet"
      use:enhance={() =>
        async ({ update }) => {
          changing = false
          await update()
        }}
      class="flex flex-wrap items-center gap-2"
    >
      <Input
        type="email"
        name="email"
        autocomplete="email"
        aria-label={m.backup_email_label()}
        placeholder={m.backup_email_label()}
        class="h-10 min-w-56 flex-1"
        data-testid="backup-email-input"
      />
      <Button type="submit" variant="outline" class="h-10" data-testid="backup-email-send">{m.backup_email_send()}</Button>
    </form>
  {/if}

  {#if backup}
    <div class="flex flex-wrap gap-2">
      {#if backup.verified && !changing}
        <Button type="button" variant="ghost" size="sm" onclick={() => (changing = true)} data-testid="backup-email-change"
          >{m.backup_email_change()}</Button
        >
      {/if}
      <form method="post" action="?/backupRemove" use:enhance>
        <Button type="submit" variant="ghost" size="sm" data-testid="backup-email-remove">{m.backup_email_remove()}</Button>
      </form>
    </div>
  {/if}

  {#if error}<p class="text-xs text-destructive" role="alert" data-testid="backup-email-error">{error}</p>{/if}
  </div>
</SettingsField>
