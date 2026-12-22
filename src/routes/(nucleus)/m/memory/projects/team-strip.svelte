<script lang="ts">
  import * as Item from '$lib/components/ui/item'
  import { Badge } from '$lib/components/ui/badge'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { sparklinePoints } from '$lib/memory/projects-board'
  import { m } from '$lib/paraglide/messages.js'
  import type { TeamOverview } from '$lib/server/memory/team-overview'

  /**
   * Projects › Team (plan/phase-projects-gtd.md, "The page" §2; chips since owner 2026-12-20): one
   * chip per person and AI co-worker in memory.team_overview's order (most tasks closed first).
   * Observations only — counts and a per-day line — never a verdict. A chip filters the board (?who=).
   * Their top projects show on hover; their next actions live on the board and in memory.team_overview.
   */
  let {
    team,
    selected,
    onselect,
  }: { team: TeamOverview; selected: string | null; onselect: (id: string | null) => void } = $props()

  const W = 44
  const H = 16
</script>

<section aria-labelledby="team-title" data-testid="projects-team">
  <!-- Phones (owner 2026-12-22, "nothing is aligned"): two equal columns on the page's own edges; a bigger team
       scrolls sideways instead of pushing the projects down. -->
  <ul
    class="gap-2 sm:mx-0 sm:flex sm:flex-wrap sm:px-0 {team.rows.length > 6
      ? '-mx-4 flex scroll-px-4 overflow-x-auto px-4'
      : 'grid grid-cols-2'}"
  >
    {#each team.rows as row (row.id)}
      {@const on = selected === row.id}
      <li class="min-w-0 shrink-0">
        <!-- A toggle chip: the kit's Item (outline, pill-shaped) around the button. -->
        <Item.Root variant="outline" size="xs" class="flex-nowrap rounded-full bg-card {on ? 'border-foreground' : ''}">
          {#snippet child({ props })}
        <button
          {...props}
          type="button"
          aria-pressed={on}
          aria-label={m.projects_team_filter({ name: row.name })}
          title={row.topProjects.map((p) => p.label).join(' · ')}
          onclick={() => onselect(on ? null : row.id)}
          data-testid="team-row"
        >
          <!-- The sidebar's avatar rule (owner 2026-12-20): 32px, the dot on the outline at 45°, ringed in the chip's card. -->
          <UserAvatar
            name={row.name}
            image={row.picture}
            round
            presence={row.presence === 'online' || row.presence === 'in_call'
              ? { userId: row.id, status: row.presence, doNotDisturb: false, lastSeenAt: null }
              : null}
            class="[--presence-ring:var(--card)]"
            dotTestid="team-row-presence"
          />
          <span class="flex min-w-0 flex-col">
            <span class="flex min-w-0 items-center gap-1.5 type-body text-foreground">
              <span class="truncate">{row.name}</span>
              {#if row.kind === 'coworker'}
                <Badge variant="muted">{m.projects_team_ai()}</Badge>
              {/if}
            </span>
            <span class="type-small truncate text-muted-foreground"
              >{m.projects_team_closed({ count: row.closed })} · 👏 {row.applauseReceived}</span
            >
          </span>
          <svg
            width={W}
            height={H}
            viewBox="0 0 {W} {H}"
            role="img"
            aria-label={m.projects_team_sparkline({ days: team.days })}
            class="hidden shrink-0 text-muted-foreground sm:block"
          >
            <polyline
              points={sparklinePoints(row.perDay, W, H)}
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linejoin="round"
              stroke-linecap="round"
            />
          </svg>
        </button>
          {/snippet}
        </Item.Root>
      </li>
    {/each}
  </ul>
</section>
