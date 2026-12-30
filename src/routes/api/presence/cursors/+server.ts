import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { cursorRooms, parsePoint, parseRoom, type CursorFrame, type CursorRooms } from '$lib/server/presence/cursors'

/**
 * Live cursors on the page you are on (src/lib/server/presence/cursors.ts).
 * GET ?room=/path is the room's live feed (SSE, `event: cursors` frames of
 * CursorFrame[]), company members only. POST { room, point } moves the
 * person's own cursor there — only from a room they have open, and only while
 * "Share where I am" is on and the person has not disabled mouse movement
 * sharing (either: { shared: false }, nothing is sent). Cursors
 * are pointer plumbing, not company state (ui-parity: transport); who is on
 * which page is the CLI's messages.presence.
 */

/** Overridable in tests. */
export const _deps: {
  rooms: () => CursorRooms
  isMember: (userId: string) => Promise<boolean>
  sharesWhere: (userId: string) => Promise<boolean>
  sharesCursor: (userId: string) => Promise<boolean>
} = {
  rooms: cursorRooms,
  isMember: async (userId) => {
    const { dbMemberStore } = await import('$lib/server/members/db-store')
    return (await dbMemberStore.getMember(userId)) !== null
  },
  sharesWhere: async (userId) => {
    const { presence } = await import('$lib/server/presence')
    return (await presence()).get(userId).shareWhere
  },
  sharesCursor: async (userId) => {
    const { cursorSharing } = await import('$lib/server/presence/cursor-sharing')
    return (await cursorSharing()).get(userId)
  },
}

const KEEPALIVE_MS = 25_000

function cursorName(u: NonNullable<App.Locals['user']>): string {
  return u.firstName?.trim() || u.name?.trim().split(/\s+/)[0] || u.email
}

export const GET: RequestHandler = async ({ locals, url, request }) => {
  if (!locals.user) error(401, 'Unauthorized')
  const room = parseRoom(url.searchParams.get('room'))
  if (!room) error(400, 'Expected ?room=/a/path/in/the/app')
  if (!(await _deps.isMember(locals.user.id))) error(403, 'Only members of the company see live cursors')
  const userId = locals.user.id
  const rooms = _deps.rooms()
  const encoder = new TextEncoder()
  let stop = () => {}
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let done = false
      const write = (text: string) => {
        if (!done) controller.enqueue(encoder.encode(text))
      }
      const leave = rooms.subscribe(room, userId, (frames: CursorFrame[]) =>
        write(`event: cursors\ndata: ${JSON.stringify(frames)}\n\n`),
      )
      const keepalive = setInterval(() => write(': keepalive\n\n'), KEEPALIVE_MS)
      stop = () => {
        if (done) return
        done = true
        clearInterval(keepalive)
        leave()
      }
      if (request.signal.aborted) stop()
      else request.signal.addEventListener('abort', stop, { once: true })
    },
    cancel() {
      stop()
    },
  })
  return new Response(body, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
  })
}

export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user) error(401, 'Unauthorized')
  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    error(400, 'Expected JSON body { room, point }')
  }
  const room = parseRoom(body?.room)
  const point = parsePoint(body?.point)
  if (!room || point === undefined) error(400, 'Expected { room: "/a/path", point: { x: 0–1, y: ≥ 0 } | null }')
  const rooms = _deps.rooms()
  // Membership was checked when the room was opened; a move from a room the person does not have open is refused.
  if (!rooms.inRoom(room, locals.user.id)) error(409, 'Open the room’s live feed before moving a cursor in it')
  const userId = locals.user.id
  if (!(await _deps.sharesWhere(userId)) || !(await _deps.sharesCursor(userId))) return json({ shared: false })
  rooms.move(room, userId, cursorName(locals.user), point)
  return json({ shared: true })
}
