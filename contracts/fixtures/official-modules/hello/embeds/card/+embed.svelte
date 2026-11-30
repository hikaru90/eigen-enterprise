<script lang="ts">
  import { enhance } from '$app/forms'

  let {
    data,
    form,
  }: {
    data: { greeted: number; hostPath: string }
    form: { greeting?: string; error?: string } | null
  } = $props()

  // Client-only state: it changes only once the embed is hydrated.
  let count = $state(0)
</script>

<div class="flex flex-col gap-2 rounded-md border p-4" data-testid="hello-card">
  <h2 class="text-lg font-medium">Hello card</h2>
  <p data-testid="hello-card-greeted">Greeted {data.greeted}</p>
  <p data-testid="hello-card-host">On {data.hostPath}</p>
  <button type="button" class="self-start rounded-md border px-3" onclick={() => (count += 1)}>
    Card clicked {count}
  </button>
  <form method="POST" action="?/greet" use:enhance class="flex gap-2">
    <input name="name" class="rounded-md border border-input px-2" aria-label="Card name" />
    <button class="rounded-md bg-primary px-3 text-primary-foreground">Greet from card</button>
  </form>
  {#if form?.greeting}<p class="text-success">{form.greeting}</p>{/if}
  {#if form?.error}<p class="text-destructive">{form.error}</p>{/if}
</div>
