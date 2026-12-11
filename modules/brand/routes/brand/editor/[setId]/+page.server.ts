import { randomUUID } from 'node:crypto'
import { error } from '@sveltejs/kit'
import { z } from 'zod'
import { pageHost } from 'eigen-sdk/official'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { requireAdmin } from '../../../../auth'

/**
 * Visual editor surface (phase-2d M6, V8). Owner/admin only: loads one visual
 * set (draft expected — writes are draft-only) through the kernel registry,
 * the same path MCP uses. All edits go through
 * POST /api/brand/visual-sets/[id]/update -> brand.visual_set_update.
 */
export const load = (async (event) => {
  const user = await requireAdmin(event.locals.user)
  const setId = z.string().uuid().safeParse(event.params.setId)
  if (!setId.success) {
    // A malformed id names no set: the same plain 404 as an unknown one.
    error(404, 'Visual set not found')
  }
  const set = (await pageHost().run(
    'brand.visual_set_get',
    { setId: setId.data },
    {
      principal: { id: user.id, kind: 'human' as const, roles: ['admin'] },
      requestId: randomUUID(),
    },
  )) as {
    id: string
    status: string
    name: string
    seeds: Record<string, unknown> | null
    cssVars: Record<string, string>
    darkCssVars: Record<string, string> | null
    pins: Record<string, string>
  } | null

  if (!set) {
    error(404, 'Visual set not found')
  }
  return { set }
}) satisfies PageServerLoad
