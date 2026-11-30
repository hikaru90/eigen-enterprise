<script lang="ts">
  import { getPresenceFocus } from '$lib/presence/focus.svelte'

  // §13: the core's presence focus, bridged into the island; it follows the core's value.
  const focus = getPresenceFocus()
</script>

<p data-testid="hello-focus">
  focus: {focus.item ? `${focus.item.kind} ${focus.item.id}` : 'none'}
</p>
<button
  type="button"
  class="self-start rounded-md border px-3"
  onclick={() => focus.set({ kind: 'drive_file', id: 'hello-file' })}>Open hello-file</button
>
<button type="button" class="self-start rounded-md border px-3" onclick={() => focus.set(null)}
  >Close it</button
>
