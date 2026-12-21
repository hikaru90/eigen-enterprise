<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { enhance } from '$app/forms'
  import AiUsageMeter from '$lib/components/ai-usage-meter.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import type { MemberAiUsageView } from '$lib/kernel/member-ai-cap-tools'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Settings → AI provider, "Daily AI cap per member" (DC3). Owner and admins set the cap
   * (?/setMemberAiCap → settings.member_ai_cap_set); everyone sees their own usage today
   * (settings.my_ai_usage). Over the cap, a member's model calls wait until midnight UTC.
   */
  let {
    usage,
    canManage,
    message,
  }: { usage: MemberAiUsageView; canManage: boolean; message?: string } = $props()

  const dollars = (value: number) => `$${value.toFixed(2)}`
</script>

<section class="space-y-3" data-testid="member-ai-cap">
  <div>
    <Heading level={3}>{m.settings_ai_cap_title()}</Heading>
    <p class="mt-1 text-sm text-muted-foreground">
      {m.settings_ai_cap_intro()}
    </p>
  </div>

  <div class="space-y-3 rounded-lg border border-border p-4">
    {#if canManage}
      <form method="post" action="?/setMemberAiCap" use:enhance class="flex items-end gap-3">
        <div class="space-y-1.5">
          <Label for="member-ai-cap">{m.settings_ai_cap_label()}</Label>
          <Input
            dictation={false}
            id="member-ai-cap"
            name="capUsd"
            type="number"
            min="0.01"
            step="0.01"
            inputmode="decimal"
            value={usage.capUsd === null ? '' : usage.capUsd.toFixed(2)}
            placeholder={m.settings_ai_cap_placeholder()}
            class="w-40 font-mono"
          />
        </div>
        <Button type="submit" variant="outline">{m.settings_ai_cap_save()}</Button>
      </form>
    {:else}
      <p class="text-sm" data-testid="member-ai-cap-value">
        {usage.capUsd === null ? m.settings_ai_cap_none() : m.settings_ai_cap_value({ amount: dollars(usage.capUsd) })}
      </p>
    {/if}

    <div class="rounded-xl bg-muted/50 px-3 py-2.5" data-testid="member-ai-usage">
      <AiUsageMeter {usage} testid="member-ai-usage-meter" />
    </div>

    {#if message}
      <p class="text-sm text-muted-foreground" role="status">{message}</p>
    {/if}
  </div>
</section>
