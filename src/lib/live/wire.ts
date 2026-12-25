/**
 * The live channel between the server and an open tab (owner 2026-12-25: "I need live feedback if
 * something happens when something happens"): one web socket per tab on LIVE_PATH. It carries only
 * WHAT changed (topics), never content: the tab reads its own data again, through the normal load, with
 * the person's own rights. A web socket and not one more event stream, because a browser opens at most
 * six HTTP/1.1 connections per host and the shell's streams already hold up to five of them.
 */
export const LIVE_PATH = '/api/live'

/** The person's bell (notifications.inbox) changed. */
export const BELL_TOPIC = 'bell'
/** Everything may have changed: signals may have been missed (the connection was down). */
export const ALL_TOPICS = '*'

/** A frame from the server; no topics: only a sign of life. */
export type LiveFrame = { topics: string[] }

/** The server says it is there this often; a tab that hears nothing for LIVE_SILENT_MS connects again. */
export const LIVE_BEAT_MS = 25_000
export const LIVE_SILENT_MS = 60_000
