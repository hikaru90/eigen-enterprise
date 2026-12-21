<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { fade, fly } from 'svelte/transition'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The boot sequence's opening (phase-2e), ONE piece for every first run:
   * the owner's company onboarding (welcome-wizard.svelte) and the member
   * first-run (member-welcome.svelte) both render it, so the two can never
   * drift apart (owner, 2026-12-01). `boot` is the point of light's moment
   * (the orb blooms above it, boot-orb.svelte; the swell plays from
   * openBootSequence in $lib/onboarding/boot-sequence), `hello` the greeting.
   * A click advances; the parent owns the timers and the keys.
   */
  let {
    act,
    greeting,
    motion,
    continueLabel = m.member_welcome_continue(),
    onadvance,
  }: {
    act: 'boot' | 'hello'
    /** "Hello, {name}." — or "Hello." when the name is unknown. */
    greeting: string
    /** 1, or 0 under prefers-reduced-motion (the transitions drop to 0 ms). */
    motion: number
    continueLabel?: string
    onadvance: () => void
  } = $props()
</script>

<div data-testid="boot-opening" data-act={act}>
  {#if act === 'boot'}
    <div class="text-center" in:fade={{ duration: 400 * motion }}>
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground cursor-pointer text-sm tracking-wide"
        onclick={onadvance}
        aria-label={continueLabel}
      >
        ·
      </button>
    </div>
  {:else}
    <div in:fly={{ y: 10 * motion, duration: 700 * motion }}>
      <Heading level={1} class="justify-center text-center text-balance">
        <button type="button" class="cursor-pointer text-inherit" onclick={onadvance} aria-label={continueLabel}>
          {greeting}
        </button>
      </Heading>
    </div>
  {/if}
</div>
