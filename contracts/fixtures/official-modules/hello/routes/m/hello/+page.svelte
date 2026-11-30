<script lang="ts">
  import { enhance } from '$app/forms'
  import { Badge } from '$lib/components/ui/badge'

  let {
    data,
    form,
  }: { data: { dbOk: boolean }; form: { greeting?: string; error?: string } | null } = $props()
</script>

<p>Hello from the hello module.</p>
<Badge variant={data.dbOk ? 'default' : 'destructive'}>
  {data.dbOk ? 'database ok' : 'database down'}
</Badge>
<form method="POST" action="?/greet" use:enhance class="flex gap-2">
  <input name="name" class="rounded-md border border-input px-2" aria-label="Name" />
  <button class="rounded-md bg-primary px-3 text-primary-foreground">Greet</button>
</form>
{#if form?.greeting}<p class="text-success">{form.greeting}</p>{/if}
{#if form?.error}<p class="text-destructive">{form.error}</p>{/if}
