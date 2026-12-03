<script lang="ts">
  /**
   * Test stub for provider-onboarding.svelte (mocked in welcome-wizard.svelte.spec.ts).
   * Models only the contract the boot sequence cares about: it renders, and it
   * reports success through the explicit `onconnected` callback.
   */
  import { m } from '$lib/paraglide/messages.js'

  let { onconnected }: { onconnected?: () => void } = $props()
</script>

<div data-testid="provider-onboarding">{m.ui_test_stub_provider_onboarding()}</div>
<button type="button" data-testid="simulate-connected" onclick={() => onconnected?.()}>
  {m.ui_test_stub_simulate_connected()}
</button>
