<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { resolve } from '$app/paths'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * "Who can see your Memory" — stated where people decide whether to write
   * down a worry. Every sentence is what the code does; the facts are pinned
   * by src/lib/server/memory/memory-access.integration.spec.ts and the delete
   * specs next to it:
   * - RLS (src/lib/server/db/enable_rls.sql) scopes every Memory table to the
   *   signed-in person's user id, whatever their company role. Shared Memory
   *   (drizzle/0164, plan/shared-memory-voice-agent-tools.md §1): projects and
   *   notes are shared with every member by default — a project with its tasks
   *   (task thoughts linked to it), their order, milestones and dates — read-only
   *   for everyone but their owner; one switched to Private is the owner's alone,
   *   no admin or owner override. Thoughts, Capture and tasks outside a shared
   *   project stay the person's own. memory-sharing.integration.spec.ts pins it.
   *   The Roadmap system project lives in the owner's Memory and is always
   *   shared — admins and the agent's roadmap.* tools change it
   *   (src/lib/core-modules/orchestrator/roadmap).
   * - The company brain acts as a person (CB3): in a person's own conversation
   *   its memory.* kernel tools run as THAT person (delegated principal, RLS of
   *   that person — src/lib/core-modules/memory/tools.ts, src/lib/server/kernel/principal-scope.ts),
   *   so it reads their Memory plus what colleagues share; another person's turn
   *   runs as them and reaches only what this person shares.
   * - API keys authenticate only /api/mcp and /api/mail/send; MCP needs the
   *   key's "MCP access"; its delete_thought archives, delete_project dismisses.
   * - Capture, enrichment and search go through the gateway to the server's AI
   *   provider; speech-to-text always goes to OpenRouter (llm-client.ts). Memory's
   *   calls say `contentOrigin: 'memory'` (memory-content-origin.spec.ts): the
   *   gateway logs and keeps their model, size, cost and timing — in server logs,
   *   the AI usage log (activity_call_log) — never their text; the server sends PostHog
   *   nothing (box capture retired, plan/traces-phone-home.md T6). Memory's
   *   own log lines carry ids and sizes; its pages send PostHog nothing read off
   *   the page (enterPrivateAnalyticsSurface).
   * - Delete (deleteThoughtForUser) removes the row and everything derived;
   *   backups (ee, owner-configured retention) and log lines / AI usage previews
   *   written before this change keep their copies.
   * Shown on demand in Memory's "?" popover next to its title (Contribute
   * 19fc700d, b732961f), on every Memory tab.
   */
</script>

<section
  aria-labelledby="memory-privacy-title"
  class="space-y-1.5"
  data-testid="memory-privacy-note"
>
  <Heading level={2} id="memory-privacy-title" class="text-foreground">{m.memory_privacy_title()}</Heading>
  <ul class="list-disc space-y-1 pl-4">
    <li>{m.memory_privacy_shared()}</li>
    <li>{m.memory_privacy_brain()}</li>
    <li>{m.memory_privacy_ai()}</li>
    <li>{m.memory_privacy_stored()}</li>
    <li>
      {m.memory_privacy_delete()}
      <a href={resolve('/m/memory/settings#your-data')}> {m.memory_privacy_delete_all()} </a>
    </li>
  </ul>
</section>
