import { json } from '@sveltejs/kit'
import type { RequestHandler } from '$lib/module-kit/types'

export const GET: RequestHandler = () => json({ pong: true })
