<script lang="ts">
  import type { Snippet } from 'svelte'

  let { data, children }: { data: { moduleName: string }; children: Snippet } = $props()
</script>

<section class="flex flex-col gap-4 p-6">
  <h1 class="text-2xl font-medium tracking-[0.0137em] text-foreground">{data.moduleName} module</h1>
  {@render children()}
</section>
