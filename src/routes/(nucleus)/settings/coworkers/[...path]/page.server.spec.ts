import { describe, expect, it } from 'vitest'
import { load } from './+page.server'

const run = (path: string, search = '') => {
  try {
    load({ params: { path }, url: new URL(`https://x.test/settings/coworkers${path ? `/${path}` : ''}${search}`) } as never)
  } catch (e) {
    return e as { status: number; location: string }
  }
  throw new Error('no redirect')
}

describe('Settings → Co-workers left the Company menu (32b03bf4): old links lead to AI Co-workers', () => {
  it('redirects /settings/coworkers to /coworkers, keeping the rest of the path and the query', () => {
    expect(run('')).toMatchObject({ status: 308, location: '/coworkers' })
    expect(run('x', '?a=1')).toMatchObject({ status: 308, location: '/coworkers/x?a=1' })
  })
})
