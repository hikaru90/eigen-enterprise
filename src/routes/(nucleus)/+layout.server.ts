import type { LayoutServerLoad } from './$types'
import { error } from '@sveltejs/kit'
import { env } from '$env/dynamic/private'
import { isHosted } from '$lib/server/hosted'
import type { UnreadSeed } from '$lib/messages/unread-count.svelte'
import { loadEmbed } from '$lib/module-host/embed'
import type { EmbedPayload } from '$lib/module-host/embed-payload'
import { getPort } from '$lib/module-host/ports'
import { pluginOffMessage } from '$lib/plugins/routes'
import type { MessagesChat } from '$lib/ports/messages'
import { userCapabilities } from '$lib/server/auth/require-capability'
import { appKernel } from '$lib/server/boot'
import { speechToTextReadiness } from '$lib/server/llm/speech-readiness'
import { companyIdentity } from '$lib/server/overview/sources'
import { supportBubble, supportPassFromEnv, type SupportBubble } from '$lib/server/support/pass'
import { loadCallWaitingAlertsEnabled } from '$lib/server/settings/notification-settings'
import { buildShellNav, type ShellData } from '$lib/shell/nav'
import type { ShellAttention } from '$lib/kernel/shell-tools'
import { sidebarAttentionFor } from '$lib/server/shell/attention-live'
import { ASSISTANT_MODULE_ID } from '../../lib/core-modules/assistant/manifest'

/**
 * The app shell's data for signed-in pages: the company's name and logo
 * (Settings → Company), what this person may open and do (one capability set
 * from the same rules the route guards use — every menu, tab and card
 * decides from it), the nav (the module registry plus activation state,
 * without pages they can't open) and whether dictation can work (every text
 * box with a mic reads it, so the mic says what is missing instead of failing
 * after a recording). Signed-out visitors get no shell (their pages redirect
 * to /login on their own).
 */
/**
 * Which always-on feeds the shell may open: the call feed (`/api/calls/stream`)
 * needs Calls, the presence beat (`/api/messages/presence`) needs Messages.
 * With the plugin off the gate answers 409, so the shell must not open them.
 */
export type LiveFeeds = { calls: boolean; presence: boolean }

/**
 * The sidebar's Messages counter (wish f397009a): each conversation's unread
 * count and the event id they were read at — the shell's messages stream
 * resumes from it, so nothing committed in between is lost.
 */
async function messagesUnread(userId: string): Promise<UnreadSeed> {
  // Messages is an official module: its `messages.chat` port, looked up now.
  return (await getPort<MessagesChat>('messages.chat')).unreadSeed(userId)
}

export const load: LayoutServerLoad = async (event): Promise<{ shell: ShellData | null; liveFeeds?: LiveFeeds; messagesUnread?: UnreadSeed; shellAttention?: Promise<ShellAttention>; callWaitingAlerts?: boolean; coworkerProfile?: EmbedPayload | null; support?: SupportBubble | null }> => {
  const { locals } = event
  if (!locals.user) return { shell: null }
  // A page of a switched-off plugin (the plugin gate, src/hooks.server.ts): one
  // clear page instead of the plugin's own, which would fail or work regardless.
  if (locals.pluginOff) error(404, { message: pluginOffMessage(locals.pluginOff.name), pluginOff: locals.pluginOff })
  // The sidebar's numbers and marks (owner, 2026-12-20; shell.attention as this person): started
  // first and handed over unawaited, so SvelteKit streams them and no page waits for the modules'
  // reads. This load re-runs on every navigation (it reads the address), so they are fresh after
  // each; the layout asks /api/shell/attention again when the tab comes back. Never rejects (a
  // module's failure is logged and left out).
  const shellAttention = sidebarAttentionFor(locals.user.id)
  const kernel = await appKernel()
  const [identity, capabilities, activations] = await Promise.all([
    companyIdentity(),
    userCapabilities(locals.user.id),
    kernel.activations.list(),
  ])
  const messagesOn = activations.get('messages') === true
  const callsOn = activations.get('calls') === true
  return {
    ...(messagesOn ? { messagesUnread: await messagesUnread(locals.user.id) } : {}),
    shellAttention,
    // Wish round 12-10: the "people are waiting in your call" card + jingle (Settings → Notifications).
    callWaitingAlerts: callsOn && (await loadCallWaitingAlertsEnabled(locals.user.id)),
    // A co-worker's profile panel: co-workers' embed `coworkers.profile-panel`, while the address names
    // one (`?coworker=<id>`, set by openCoworkerProfile); null when co-workers is off (no panel).
    coworkerProfile: event.url.searchParams.has('coworker') ? await loadEmbed(event, 'coworkers.profile-panel') : null,
    // "Help from eigenEnterprise" (plan/phase-support-channels.md): only on a hosted box Cloud gave a pass.
    support: supportBubble(supportPassFromEnv(env), { name: locals.user.name, email: locals.user.email }),
    liveFeeds: { calls: callsOn, presence: activations.get('messages') === true },
    shell: {
      companyName: identity.name,
      companyLogo: identity.logo?.url ?? null,
      capabilities,
      nav: buildShellNav(kernel.modules.list(), activations, capabilities),
      assistant: activations.get(ASSISTANT_MODULE_ID) === true,
      dictation: await speechToTextReadiness(locals.user.id),
      // The top bar's "Make a wish" button (the Make a wish module's embed; null: not loaded, no button).
      wish: await loadEmbed(event, 'contribute.wish-button'),
      hosted: isHosted(),
    },
  }
}
