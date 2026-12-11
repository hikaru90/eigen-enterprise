import type { HostedAddressUse } from '../../../../contracts/sdk/official/published/domains/domains'
import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { HostTargetError } from '$lib/server/domains/targets'
import { hostedAddressRoute, type HostedAddressRouteDeps } from './hosted-address'

function ev(user = true) {
  const url = new URL('https://os.test/api/onboarding/hosted-address')
  return {
    locals: (user ? { user: { id: 'u1', email: 'ada@acme.test' } } : {}) as App.Locals,
    url,
    request: new Request(url, { method: 'POST' }),
  }
}

const used: HostedAddressUse = {
  mailDomain: 'acme.eigenenterprise.app',
  siteHost: 'www.acme.eigenenterprise.app',
  added: true,
  mail: 'verifying',
  sender: null,
  message: 'acme.eigenenterprise.app is being set up for email.',
}

function deps(over: Partial<HostedAddressRouteDeps> = {}): HostedAddressRouteDeps {
  return { role: vi.fn(async () => 'owner' as const), use: vi.fn(async () => used), ...over }
}

describe('POST /api/onboarding/hosted-address (the Domain act: "Use <slug>.eigenenterprise.app for now")', () => {
  it('runs domains.use_hosted_address as the signed-in owner and answers with its result', async () => {
    const d = deps()
    const res = await hostedAddressRoute(d)(ev())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, ...used })
    expect(d.use).toHaveBeenCalledWith('u1')
  })

  it('a refusal (no hosted address, not eigenEnterprise Mail) is the tool’s plain sentence', async () => {
    for (const err of [
      new KernelError('not_configured', 'This company has no free eigenenterprise.app address.'),
      new HostTargetError('This server sends with your own Amazon SES.'),
    ]) {
      const res = await hostedAddressRoute(deps({ use: vi.fn(async () => Promise.reject(err)) }))(ev())
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe(err.message)
    }
  })

  it('members and signed-out requests are refused before anything runs', async () => {
    const d = deps({ role: vi.fn(async () => 'member' as const) })
    expect((await hostedAddressRoute(d)(ev())).status).toBe(403)
    expect((await hostedAddressRoute(d)(ev(false))).status).toBe(401)
    expect(d.use).not.toHaveBeenCalled()
  })

  it('any other failure is loud (not turned into a refusal)', async () => {
    const d = deps({ use: vi.fn(async () => Promise.reject(new Error('db down'))) })
    await expect(hostedAddressRoute(d)(ev())).rejects.toThrow('db down')
  })
})
