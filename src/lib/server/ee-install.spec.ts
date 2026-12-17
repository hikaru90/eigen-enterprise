import { describe, expect, it } from 'vitest'
import { eeInstallAnswer } from './ee-install'

describe('/.well-known/ee-install', () => {
  it('answers the install id of the hub identity', async () => {
    const port = { installKey: async () => ({ installId: '6bf65e6c-9495-442c-8f7b-d74dda624076', publicKey: 'pub', privateKey: 'priv' }), traceHub: {} as never }
    const r = await eeInstallAnswer(async () => port)
    expect(r).toEqual({ status: 200, body: { v: 1, install_id: '6bf65e6c-9495-442c-8f7b-d74dda624076' } })
    expect(JSON.stringify(r)).not.toMatch(/priv|pub"/)
  })

  it('404 without Contribute', async () => {
    expect((await eeInstallAnswer(async () => null)).status).toBe(404)
  })
})
