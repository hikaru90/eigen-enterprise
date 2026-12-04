<script lang="ts">
  import { navigating } from '$app/state'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The app's loading indicator (owner, 2026-12-04): a thin bar across the top of the window while a
   * page change waits for its data. It fades in only after 200 ms (CSS, no timer), so quick changes
   * stay quiet and a slow one is never silent. It grows towards the end and is gone once the page shows.
   */
</script>

{#if navigating.to}
  <div class="nav-progress" role="progressbar" aria-label={m.nav_loading()} aria-busy="true" data-testid="nav-progress">
    <div class="nav-progress-bar"></div>
  </div>
{/if}

<style>
  .nav-progress {
    position: fixed;
    inset: 0 0 auto 0;
    z-index: 100;
    height: 3px;
    pointer-events: none;
    opacity: 0;
    animation: nav-progress-in 150ms ease-out 200ms forwards;
  }
  .nav-progress-bar {
    height: 100%;
    background: var(--tone-yellow);
    transform-origin: left;
    animation: nav-progress-grow 10s cubic-bezier(0.08, 0.7, 0.2, 1) 200ms both;
  }
  @keyframes nav-progress-in {
    to {
      opacity: 1;
    }
  }
  @keyframes nav-progress-grow {
    from {
      transform: scaleX(0.08);
    }
    to {
      transform: scaleX(0.94);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .nav-progress-bar {
      animation: none;
      transform: scaleX(1);
    }
  }
</style>
