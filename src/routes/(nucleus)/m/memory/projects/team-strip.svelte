<script lang="ts">
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { sparklinePoints } from '$lib/memory/projects-board'
  import { m } from '$lib/paraglide/messages.js'
  import type { TeamOverview } from '$lib/server/memory/team-overview'

  /**
   * Projects › Team (plan/phase-projects-gtd.md, "The page" §2): one compact row per person and AI
   * co-worker in memory.team_overview's order (most tasks closed first). Observations only — counts,
   * a per-day line, what they work on — never a verdict. A row filters the projects below (?who=).
   */
  let {
    team,
    selected,
    onselect,
  }: { team: TeamOverview; selected: string | null; onselect: (id: string | null) => void } = $props()

  const W = 56
  const H = 18
</script>

<section aria-labelledby="team-title" data-testid="projects-team">
  <h2 id="team-title" class="mb-2 text-sm font-medium text-foreground">{m.projects_team_title()}</h2>
  <ul class="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
    {#each team.rows as row (row.id)}
      {@const on = selected === row.id}
      <li>
        <button
          type="button"
          class="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[auto_minmax(9rem,14rem)_auto_minmax(0,1fr)_minmax(0,1fr)] {on
            ? 'bg-muted'
            : ''}"
          aria-pressed={on}
          aria-label={m.projects_team_filter({ name: row.name })}
          onclick={() => onselect(on ? null : row.id)}
          data-testid="team-row"
        >
          <span class="relative">
            <UserAvatar name={row.name} image={row.picture} size="sm" round />
            {#if row.presence === 'online' || row.presence === 'in_call'}
              <span
                class="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-card bg-[var(--tone-green)]"
                title={m.projects_team_online()}
              ></span>
            {/if}
          </span>
          <span class="flex min-w-0 items-center gap-1.5">
            <span class="truncate text-sm text-foreground">{row.name}</span>
            {#if row.kind === 'coworker'}
              <span class="shrink-0 rounded-full bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground"
                >{m.projects_team_ai()}</span
              >
            {/if}
          </span>
          <span class="flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground">
            <span>{m.projects_team_closed({ count: row.closed })} · 👏 {row.applauseReceived}</span>
            <svg
              width={W}
              height={H}
              viewBox="0 0 {W} {H}"
              role="img"
              aria-label={m.projects_team_sparkline({ days: team.days })}
              class="text-foreground/60"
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
          </span>
          <span class="col-span-3 flex min-w-0 flex-wrap gap-1 md:col-span-1">
            {#each row.topProjects as p (p.id)}
              <span class="max-w-[12rem] truncate rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">{p.label}</span>
            {/each}
          </span>
          <span class="col-span-3 min-w-0 text-xs text-muted-foreground md:col-span-1">
            {#if row.nextActions.items.length > 0 || row.nextActions.privateCount > 0}
              <span class="line-clamp-2">
                {row.nextActions.items.map((a) => a.title).join(' · ')}{#if row.nextActions.privateCount > 0}{row
                    .nextActions.items.length > 0
                    ? ' · '
                    : ''}{m.projects_team_private({ count: row.nextActions.privateCount })}{/if}
              </span>
            {/if}
          </span>
        </button>
      </li>
    {/each}
  </ul>
</section>
