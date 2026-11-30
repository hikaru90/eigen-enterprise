/**
 * The makers' hub as a box's traces exporter reaches it (plan/traces-phone-home.md §3). Types only,
 * shared by the core (which composes it from Contribute's install identity and transport,
 * $lib/server/traces/contribute-hub.ts) and the traces module (which sends through it), so neither
 * imports the other.
 */
export type TraceHubResponse = { status: number; text: string }

/** The hub, as the box reaches it: the install's identity and transport are Contribute's (one per install). */
export type TraceHub = {
  config(): { ok: true } | { ok: false; message: string }
  /** The install is registered with the hub and not refused. */
  ready(): Promise<{ ok: true } | { ok: false; revoked: boolean; message: string }>
  /** A signed request; throws when there is no answer. */
  send(req: { method: 'POST' | 'DELETE'; path: string; body: string }): Promise<TraceHubResponse>
  /** 401: the hub does not know this install (any more) — register again next tick. */
  unauthorized(): Promise<void>
}
