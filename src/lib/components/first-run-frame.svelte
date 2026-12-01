<script lang="ts">
  import type { Snippet } from 'svelte'
  import HomeSettingsMenu from '$lib/components/home-settings-menu.svelte'

  /**
   * The full-screen frame of every first run on `/` — the owner's company
   * onboarding and the member first-run alike: the product name on top, the
   * settings cog (sound on/off, theme, sign out) in the corner, the act below.
   * The app shell stays hidden until the first run is done.
   */
  let { children }: { children: Snippet } = $props()
</script>

<div class="flex min-h-dvh w-full flex-col px-4 sm:px-6 lg:px-10">
  <header class="relative flex shrink-0 justify-center pt-6 pb-2">
    <p class="text-sm font-semibold tracking-tight text-muted-foreground">eigenEnterprise</p>
    <div class="absolute top-5 right-0 flex items-center gap-3">
      <HomeSettingsMenu />
    </div>
  </header>
  {@render children()}
</div>
