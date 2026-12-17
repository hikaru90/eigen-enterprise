<script lang="ts">
  import AuthorLayerIcon from '$lib/components/author-layer-icon.svelte'
  import { ASSISTANT_AUTHOR_LABEL } from '$lib/memory/assistant-author'
  import { authorChipClassFor } from '$lib/memory/author-layer-chrome'
  import { m } from '$lib/paraglide/messages.js'

  let {
    author = 'user',
    authorLabel,
    size = 'default',
  }: {
    author?: 'user' | 'agent'
    authorLabel?: string | null
    size?: 'default' | 'sm'
  } = $props()

  const isAgent = $derived(author === 'agent')
  // The brain's own label is stored in English as an identity; show its name in the reader's language.
  const shownLabel = $derived(authorLabel === ASSISTANT_AUTHOR_LABEL ? m.chat_panel_label() : authorLabel)
  const title = $derived(
    isAgent
      ? shownLabel
        ? m.memory_author_captured_by_named({ name: shownLabel })
        : m.memory_author_captured_by_agent()
      : m.graph_timeline_projects_filter_human(),
  )
  const label = $derived(
    isAgent ? shownLabel?.trim() || m.memory_author_agent() : m.graph_timeline_projects_filter_human(),
  )
  const chipClass = $derived(authorChipClassFor(isAgent ? 'agent' : 'user', size))
</script>

<span class={chipClass} {title}>
  <AuthorLayerIcon kind={isAgent ? 'agent' : 'user'} />
  <span class="truncate">{label}</span>
</span>
