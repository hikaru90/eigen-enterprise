<script lang="ts">
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down'
  import { Button } from '$lib/components/ui/button'
  import * as Command from '$lib/components/ui/command'
  import * as Popover from '$lib/components/ui/popover'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The combo box for a model (or voice) of the company's own provider: search its list, or type any
   * name the list does not have; that choice stays in sight under the matches. In a form, `name` posts it. A provider may list well over a thousand, so only the first matches are drawn.
   */
  let {
    id,
    options,
    recommended = [],
    value,
    placeholder,
    disabled = false,
    name,
    required = false,
    onpick,
  }: {
    id: string
    options: readonly string[]
    /** Named first and marked: models we know work well. */
    recommended?: readonly string[]
    value: string
    placeholder: string
    disabled?: boolean
    name?: string
    required?: boolean
    onpick: (value: string) => void
  } = $props()

  const SHOWN = 50
  let open = $state(false)
  let search = $state('')

  const ordered = $derived([...recommended, ...options.filter((o) => !recommended.includes(o))])
  const typed = $derived(search.trim())
  const matches = $derived(ordered.filter((o) => o.toLowerCase().includes(typed.toLowerCase())))

  function pick(choice: string) {
    open = false
    search = ''
    if (choice !== value) onpick(choice)
  }
</script>

<div class="relative">
{#if name}
  <!-- What the form posts; behind the button, so the browser's "fill this in" points at it. -->
  <input class="pointer-events-none absolute inset-0 -z-10 opacity-0" tabindex="-1" aria-hidden="true" {name} {value} {required} />
{/if}
<Popover.Root bind:open>
  <Popover.Trigger {disabled}>
    {#snippet child({ props })}
      <Button {...props} {id} variant="outline" class="w-full min-w-0 justify-between font-normal" data-testid={id}>
        <span class={['min-w-0 truncate', !value && 'text-muted-foreground']}>{value || placeholder}</span>
        <ChevronsUpDown aria-hidden="true" />
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content align="start" class="z-[70] w-(--bits-popover-anchor-width) min-w-64 p-0" data-testid="{id}-list">
    <Command.Root shouldFilter={false}>
      <Command.Input bind:value={search} placeholder={m.settings_llm_model_search()} />
      <Command.List>
        <Command.Group>
          {#each matches.slice(0, SHOWN) as option (option)}
            <Command.Item value={option} data-checked={option === value} onSelect={() => pick(option)}>
              <span class="min-w-0 truncate" title={option}
                >{recommended.includes(option) ? m.settings_llm_recommended({ model: option }) : option}</span
              >
            </Command.Item>
          {/each}
        </Command.Group>
        {#if matches.length > SHOWN}
          <p class="px-3 pb-2 text-xs text-muted-foreground">{m.settings_llm_model_more({ count: matches.length - SHOWN })}</p>
        {/if}
        {#if typed && !ordered.includes(typed)}
          <Command.Group class="sticky bottom-0 border-t border-border bg-popover">
            <Command.Item value="typed:{typed}" onSelect={() => pick(typed)} data-testid="{id}-typed">
              <span class="min-w-0 truncate">{m.settings_llm_model_use({ model: typed })}</span>
            </Command.Item>
          </Command.Group>
        {/if}
      </Command.List>
    </Command.Root>
  </Popover.Content>
</Popover.Root>
</div>
