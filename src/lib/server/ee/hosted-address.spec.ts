import { describe, expect, it } from 'vitest'
import { SubstrateError, SubstrateUnavailableError, type EeStatus } from './client'
import { readHostedAddress } from './hosted-address'

const hosted = { mailDomain: 'acme.eigenenterprise.app', siteHost: 'www.acme.eigenenterprise.app' }
const ee = (status: () => Promise<EeStatus>) => ({ status })

describe('readHostedAddress (plan/hosted-address.md H5)', () => {
  it('the hosted address ee reports', async () => {
    const status = { hostedAddress: hosted } as unknown as EeStatus
    expect(await readHostedAddress(ee(async () => status))).toEqual(hosted)
  })

  it('no ee on this server: there is no hosted address (a self-hosted copy)', async () => {
    expect(
      await readHostedAddress(ee(async () => Promise.reject(new SubstrateUnavailableError('ENOENT')))),
    ).toBeNull()
  })

  it('any other ee failure is loud', async () => {
    await expect(
      readHostedAddress(ee(async () => Promise.reject(new SubstrateError(500, 'boom')))),
    ).rejects.toThrow('boom')
  })
})
