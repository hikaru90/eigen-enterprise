<script lang="ts">
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { untrack } from 'svelte'
  import { invalidateAll } from '$app/navigation'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Connect Amazon SES from the Email page. Posts to the same endpoint as the
   * welcome wizard's email step (POST /api/onboarding/mail): Amazon gets a real
   * test email to the owner first, nothing is saved unless it went through.
   */
  let {
    initialRegion = 'eu-central-1',
    initialSender = '',
    submitLabel = m.email_ses_submit(),
  }: { initialRegion?: string; initialSender?: string; submitLabel?: string } = $props()

  const SES_REGIONS: Array<{ id: string; label: () => string }> = [
    { id: 'eu-central-1', label: m.email_ses_region_eu_central_1 },
    { id: 'eu-west-1', label: m.email_ses_region_eu_west_1 },
    { id: 'eu-west-2', label: m.email_ses_region_eu_west_2 },
    { id: 'eu-west-3', label: m.email_ses_region_eu_west_3 },
    { id: 'eu-north-1', label: m.email_ses_region_eu_north_1 },
    { id: 'us-east-1', label: m.email_ses_region_us_east_1 },
    { id: 'us-east-2', label: m.email_ses_region_us_east_2 },
    { id: 'us-west-2', label: m.email_ses_region_us_west_2 },
    { id: 'ca-central-1', label: m.email_ses_region_ca_central_1 },
    { id: 'ap-south-1', label: m.email_ses_region_ap_south_1 },
    { id: 'ap-southeast-1', label: m.email_ses_region_ap_southeast_1 },
    { id: 'ap-southeast-2', label: m.email_ses_region_ap_southeast_2 },
    { id: 'ap-northeast-1', label: m.email_ses_region_ap_northeast_1 },
    { id: 'sa-east-1', label: m.email_ses_region_sa_east_1 },
  ]

  // Seeded once from the props; the owner edits from there.
  let region = $state(untrack(() => initialRegion))
  let accessKeyId = $state('')
  let secretAccessKey = $state('')
  let emailFrom = $state(untrack(() => initialSender))
  let saving = $state(false)
  let error = $state<ShownError | null>(null)
  let verifyAddress = $state<string | null>(null)
  let sentTo = $state<string | null>(null)

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    if (saving) return
    saving = true
    error = null
    try {
      const res = await fetch('/api/onboarding/mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          region,
          accessKeyId: accessKeyId.trim(),
          secretAccessKey,
          emailFrom: emailFrom.trim(),
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        error?: string
        agent?: unknown
        needs?: string
        emailFrom?: string
        testSentTo?: string
      } | null
      if (res.status === 409 && body?.needs === 'verify_sender' && body.emailFrom) {
        verifyAddress = body.emailFrom
        return
      }
      if (!res.ok) {
        // The server's sentence (and agent report, when it sends one); else the status.
        error = shownErrorOf(body) ?? {
          error: m.email_ses_failed({ status: res.status }),
          agent: null,
        }
        return
      }
      verifyAddress = null
      sentTo = body?.testSentTo ?? null
      secretAccessKey = ''
      await invalidateAll()
    } catch (err) {
      error = { error: err instanceof Error ? err.message : String(err), agent: null }
    } finally {
      saving = false
    }
  }
</script>

<div class="max-w-2xl" data-testid="ses-connect">
  {#if sentTo}
    <p class="text-sm" role="status" data-testid="ses-connected">
      {m.email_ses_connected({ to: sentTo })}
    </p>
  {:else}
    <details class="rounded-md border border-border px-4 py-3 text-sm">
      <summary class="cursor-pointer font-medium">{m.email_ses_where()}</summary>
      <ol class="mt-3 list-decimal space-y-1.5 pl-5 text-muted-foreground">
        <li>
          {m.email_ses_step1_before()}
          <a
            class="text-foreground underline underline-offset-4"
            href="https://console.aws.amazon.com/ses/"
            target="_blank"
            rel="noopener noreferrer">{m.email_ses_console()}</a
          >{m.email_ses_step1_after()}
        </li>
        <li>
          {m.email_ses_step2_before()}
          <a
            class="text-foreground underline underline-offset-4"
            href="https://console.aws.amazon.com/iam/home#/users/create"
            target="_blank"
            rel="noopener noreferrer">{m.email_ses_user_page()}</a
          >{m.email_ses_step2_after()}
          <strong>AmazonSESFullAccess</strong> {m.email_ses_and()} <strong>AmazonSNSFullAccess</strong> {m.email_ses_step2_sns()}
        </li>
        <li>
          {m.email_ses_step3()}
        </li>
        <li>
          {m.email_ses_step4()}
        </li>
      </ol>
    </details>

    <form class="mt-4 grid gap-4 sm:grid-cols-2" onsubmit={submit}>
      <div class="grid gap-1.5">
        <Label for="ses-region">{m.email_region()}</Label>
        <select
          id="ses-region"
          bind:value={region}
          disabled={saving}
          class="h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {#each SES_REGIONS as r (r.id)}<option value={r.id}>{r.label()}</option>{/each}
        </select>
      </div>
      <div class="grid gap-1.5">
        <Label for="ses-from">{m.email_ses_from()}</Label>
        <Input
          id="ses-from"
          type="email"
          required
          placeholder={m.email_ses_from_placeholder()}
          bind:value={emailFrom}
          disabled={saving}
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="ses-key-id">{m.email_ses_key_id()}</Label>
        <Input
          dictation={false}
          id="ses-key-id"
          required
          autocomplete="off"
          bind:value={accessKeyId}
          disabled={saving}
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="ses-secret">{m.email_ses_secret()}</Label>
        <Input
          id="ses-secret"
          type="password"
          required
          autocomplete="off"
          bind:value={secretAccessKey}
          disabled={saving}
        />
      </div>
      {#if verifyAddress}
        <p class="text-sm sm:col-span-2" role="status" data-testid="ses-verify-sender">
          {m.email_ses_verify_before()} <strong>{verifyAddress}</strong>{m.email_ses_verify_after()}
        </p>
      {/if}
      {#if error}<ErrorNotice
          {...error}
          attempted={m.email_ses_attempted()}
          class="sm:col-span-2"
        />{/if}
      <div class="sm:col-span-2">
        <Button type="submit" disabled={saving} data-testid="ses-connect-submit">
          {#if saving}<LoaderCircle class="size-4 animate-spin" />{/if}
          {verifyAddress ? m.lightning_try_again() : submitLabel}
        </Button>
      </div>
    </form>
  {/if}
</div>
