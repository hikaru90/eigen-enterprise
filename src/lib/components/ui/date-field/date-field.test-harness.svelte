<script lang="ts">
  import * as Dialog from '$lib/components/ui/dialog'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'

  /** Spec host: the two fields that open a menu, inside a dialog, as most forms of the app are. */
  let { onday, onpick, onshow }: { onday: (day: string) => void; onpick: (value: string) => void; onshow: (open: boolean) => void } = $props()
  let open = $state(true)
  let day = $state('2026-12-22')
  let shows = $state('a')
</script>

<Dialog.Root bind:open={() => open, (next) => ((open = next), onshow(next))}>
  <Dialog.Content>
    <Dialog.Title>Host</Dialog.Title>
    <label>Day <Input type="date" bind:value={() => day, (next) => ((day = next), onday(next))} /></label>
    <NativeSelect aria-label="Shows" bind:value={() => shows, (next) => ((shows = next), onpick(next))}>
      <option value="a">Alpha</option>
      <option value="b">Beta</option>
    </NativeSelect>
  </Dialog.Content>
</Dialog.Root>
