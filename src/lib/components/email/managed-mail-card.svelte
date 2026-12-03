<script lang="ts">
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * eigenEnterprise Mail's account card (plan/managed-mail.md, D8): no keys,
   * no sandbox, no IAM policy — the control plane runs the SES side.
   */
  type Props = {
    region: string
    /** The default sender, or '' before the first sender on a verified domain. */
    sender: string
    paused: boolean
    /** GetTenant failed: Amazon's reason in plain words. */
    error?: string | null
    /** The server's agent report for that failure ("Copy agent instructions"). */
    agent?: AgentReport | null
  }
  let { region, sender, paused, error = null, agent = null }: Props = $props()
</script>

<dl
  class="mt-3 divide-y divide-border rounded-lg border border-border text-sm"
  data-testid="email-managed-account"
>
  <div class="px-4 py-2.5">
    <dt class="sr-only">{m.email_managed_provider()}</dt>
    <dd class="font-medium">eigenEnterprise Mail</dd>
    <p class="mt-1 text-xs text-muted-foreground">
      {m.email_managed_hint()}
    </p>
  </div>
  <div class="flex justify-between gap-4 px-4 py-2.5">
    <dt class="text-muted-foreground">{m.email_region()}</dt>
    <dd>{region}</dd>
  </div>
  <div class="flex justify-between gap-4 px-4 py-2.5">
    <dt class="text-muted-foreground">{m.email_default_sender()}</dt>
    <dd class="min-w-0 truncate">{sender || m.email_managed_none_yet()}</dd>
  </div>
  <div class="px-4 py-2.5">
    <div class="flex justify-between gap-4">
      <dt class="text-muted-foreground">{m.email_managed_sending()}</dt>
      <dd>{paused ? m.coworkers_rhythm_paused() : m.email_on()}</dd>
    </div>
    {#if paused}
      <p class="mt-1.5 text-xs text-destructive" role="alert" data-testid="email-managed-paused">
        {m.email_managed_paused()}
      </p>
    {/if}
    {#if error}<ErrorNotice
        {error}
        {agent}
        attempted={m.email_managed_attempted()}
        class="mt-1.5 text-xs"
        testid="email-managed-error"
      />{/if}
  </div>
</dl>
