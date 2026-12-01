<script lang="ts">
  /**
   * The boot sequence's orb (phase-2e): a point of light that blooms, then
   * breathes. Shared by the owner's welcome tour (welcome-wizard.svelte) and
   * the member first-run (member-welcome.svelte); `dissolving` fades it out
   * as the first run hands off into the app.
   */
  let { dissolving = false }: { dissolving?: boolean } = $props()
</script>

<div
  class="boot-orb pointer-events-none relative mb-10 size-24"
  class:boot-orb-dissolving={dissolving}
  data-testid="boot-orb"
  aria-hidden="true"
>
  <div class="boot-orb-halo absolute inset-0 rounded-full"></div>
  <div class="boot-orb-core absolute inset-6 rounded-full"></div>
</div>

<style>
  .boot-orb {
    transition:
      opacity 0.9s ease-out,
      transform 0.9s ease-out,
      filter 0.9s ease-out;
  }
  .boot-orb-dissolving {
    opacity: 0;
    transform: scale(1.6);
    filter: blur(8px);
  }
  .boot-orb-core {
    background: radial-gradient(circle at 42% 38%, #ffffff 0%, #e8e8e8 55%, #b9b9b9 100%);
    box-shadow:
      0 0 18px 4px rgba(0, 0, 0, 0.14),
      0 0 60px 12px rgba(0, 0, 0, 0.06);
    animation:
      boot-orb-bloom 1.6s cubic-bezier(0.22, 1, 0.36, 1) both,
      boot-orb-breathe 3.6s ease-in-out 1.6s infinite;
  }
  .boot-orb-halo {
    background: radial-gradient(circle, rgba(0, 0, 0, 0.05) 30%, transparent 70%);
    animation: boot-orb-bloom 2.1s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  @keyframes boot-orb-bloom {
    from {
      opacity: 0;
      transform: scale(0.2);
      filter: blur(6px);
    }
    to {
      opacity: 1;
      transform: scale(1);
      filter: blur(0);
    }
  }
  @keyframes boot-orb-breathe {
    0%,
    100% {
      transform: scale(1);
    }
    50% {
      transform: scale(1.07);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .boot-orb,
    .boot-orb-core,
    .boot-orb-halo {
      animation: none;
      transition: none;
    }
  }
</style>
