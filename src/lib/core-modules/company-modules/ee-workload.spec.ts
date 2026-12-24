import { describe, expect, it } from 'vitest'
import { EeClient, type EeTransport } from '$lib/server/ee/client'
import { generateInstallKey } from '../../../../contracts/fixtures/install-key'
import { TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI } from '../../../../contracts/fixtures/module-hub-test-key'
import { MODULE_HUB_PUBLIC_KEY_SPKI, OFFICIAL_MODULE_HUB } from '../../../../ee/src/hub-key'
import { eeModuleWorkload, trustedModuleHubKeys } from './ee-workload'

const ee = (answer: { status: number; data: unknown }) => {
  const calls: unknown[][] = []
  const transport: EeTransport = async (...call) => (calls.push(call), answer)
  return { calls, client: new EeClient(transport) }
}
const status = (moduleHub: unknown) => ee({ status: 200, data: { settings: { consoleHost: 'os.example.com', moduleHub } } }).client

describe('the hub keys this server trusts (ee status settings.moduleHub)', () => {
  it('the official hub: the keys embedded in ee; another hub: the keys root gave', async () => {
    expect(await trustedModuleHubKeys(status({ origin: OFFICIAL_MODULE_HUB, publicKeys: [] }))).toContain(MODULE_HUB_PUBLIC_KEY_SPKI)
    const { publicKey } = generateInstallKey()
    expect(await trustedModuleHubKeys(status({ origin: 'https://hub.example.com', publicKeys: [publicKey] }))).toEqual([publicKey])
  })
  it('never the public test key, and an explicit error when ee names no hub', async () => {
    await expect(trustedModuleHubKeys(status({ origin: 'https://hub.example.com', publicKeys: [TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI] }))).rejects.toThrow(/TEST key/)
    await expect(trustedModuleHubKeys(status(undefined))).rejects.toMatchObject({ code: 'not_configured' })
  })
})

describe('a module’s secret goes to ee’s own store', () => {
  const body = { name: 'API_KEY', value: 'v-1', author: 'owner-1' }
  it('POST /v1/secrets for the workload mod-<id>', async () => {
    const { calls, client } = ee({ status: 200, data: { ok: true, reconcileError: null } })
    await eeModuleWorkload(client).setSecret('hello', body)
    expect(calls).toEqual([['POST', '/v1/secrets', { workload: 'mod-hello', ...body }]])
  })
  it('a module ee is still building, and a restart that failed, are said in a sentence', async () => {
    await expect(eeModuleWorkload(ee({ status: 404, data: { detail: 'no workload mod-hello' } }).client).setSecret('hello', body)).rejects.toMatchObject({ code: 'module_not_running', message: expect.stringContaining('still being installed') })
    await expect(eeModuleWorkload(ee({ status: 200, data: { ok: true, reconcileError: 'mod-hello did not start' } }).client).setSecret('hello', body)).rejects.toMatchObject({ message: 'The key is saved, but the server could not apply it: mod-hello did not start' })
  })
})
