<script lang="ts">
  import { Badge } from '$lib/components/ui/badge'
  import { TONE } from './format'
  import type { RecordColor } from './types'

  /**
   * A stage or option as the coloured label it is everywhere (table, board, record page): its words on a light
   * tint of its colour. The words are always there: the colour never says anything on its own.
   */
  let { title, color, id = null }: { title: string; color: RecordColor; id?: string | null } = $props()
</script>

<Badge variant="tone" class="max-w-full min-w-0 shrink" style="--badge-tone: {TONE[color]}" {title} data-option={id} data-color={color}>
  <span class="truncate leading-normal">{title}</span>
</Badge>
