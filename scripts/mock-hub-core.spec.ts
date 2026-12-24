import { describe, expect, it } from 'vitest'
import { HUB_PATHS, signHubRequest } from '$lib/contribute/contract'
import { MODULE_HUB_PATHS } from '$lib/module-hub/contract'
import { MODULE_STORE_PATHS, storeModuleAnswer, storeModulesAnswer, storeSubmissionsAnswer, storeSubmitAnswer } from '$lib/module-hub/store-wire'
import { generateInstallKey } from '../contracts/fixtures/install-key'
import { bundleOf, publishBody } from '../contracts/fixtures/module-hub-bundles'
import { TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI } from '../contracts/fixtures/module-hub-test-key'
import { verifyReceipt } from '../contracts/module-receipt'
import { createMockHub } from './mock-hub-core'

const NOW = Date.parse('2026-11-13T12:00:00Z')
const REMOTE = '6f1c8e0a-1b2c-4d3e-8f40-5a6b7c8d9e0f'

const payload = {
  v: 1,
  remote_id: REMOTE,
  summary: 'Keep replies in threads',
  language: 'en',
  kind: 'bug',
  area: 'messages',
  status: 'requested',
  score: 1,
  app_version: '0.5.9',
  created_day: '2026-11-13',
  shipped_day: null,
}

function setup() {
  const hub = createMockHub(() => NOW)
  const key = generateInstallKey()
  const reg = JSON.stringify({ v: 1, install_id: key.installId, public_key: key.publicKey, app_version: '0.5.9' })
  const signed = (method: string, path: string, body: string, privateKey = key.privateKey) =>
    hub.receive(method, path, signHubRequest({ method, path, body, installId: key.installId, privateKey, now: NOW }), body)
  return { hub, key, reg, signed }
}

describe('mock hub (contract-checked, signature-verified)', () => {
  it('registers, then accepts a signed PUT of exactly the contract and records both', () => {
    const { hub, reg, signed } = setup()
    expect(hub.receive('POST', HUB_PATHS.register, {}, reg).status).toBe(201)
    expect(signed('PUT', HUB_PATHS.contribution(REMOTE), JSON.stringify(payload)).status).toBe(201)
    expect(signed('PUT', HUB_PATHS.contribution(REMOTE), JSON.stringify({ ...payload, score: 2 })).status).toBe(200)
    expect(hub.requests.map((r) => [r.method, r.status, r.signatureOk])).toEqual([
      ['POST', 201, null],
      ['PUT', 201, true],
      ['PUT', 200, true],
    ])
    expect(JSON.parse(hub.requests[1].body)).toEqual(payload)
  })

  it('refuses an unregistered install, a signature by another key, and an extra key in the body', () => {
    const { hub, reg, signed } = setup()
    expect(signed('PUT', HUB_PATHS.contribution(REMOTE), JSON.stringify(payload)).status).toBe(401)
    hub.receive('POST', HUB_PATHS.register, {}, reg)
    expect(signed('PUT', HUB_PATHS.contribution(REMOTE), JSON.stringify(payload), generateInstallKey().privateKey)).toMatchObject({
      status: 401,
      signatureOk: false,
    })
    expect(signed('PUT', HUB_PATHS.contribution(REMOTE), JSON.stringify({ ...payload, title: 'raw' })).status).toBe(400)
    expect(hub.contributions.size).toBe(0)
  })

  it('DELETE withdraws one with an empty body; a body is refused', () => {
    const { hub, key, reg, signed } = setup()
    hub.receive('POST', HUB_PATHS.register, {}, reg)
    signed('PUT', HUB_PATHS.contribution(REMOTE), JSON.stringify(payload))
    expect(signed('DELETE', HUB_PATHS.contribution(REMOTE), '{}').status).toBe(400)
    expect(signed('DELETE', HUB_PATHS.contribution(REMOTE), '')).toMatchObject({ status: 200, answer: { deleted: true } })
    expect(hub.contributions.size).toBe(0)
    expect(signed('DELETE', HUB_PATHS.install(key.installId), '')).toMatchObject({ status: 200, answer: { deleted: 0 } })
  })
})

describe('mock hub: module endpoints (the hub wire contract in memory, TEST-ONLY receipt key)', () => {
  it('a registered install publishes hello and gets a receipt under the test key; an unregistered one gets 401', async () => {
    const { hub, key, reg } = setup()
    const body = publishBody(bundleOf())
    const path = MODULE_HUB_PATHS.publish
    const sign = (now: number) => signHubRequest({ method: 'POST', path, body, installId: key.installId, privateKey: key.privateKey, now })
    expect((await hub.receiveModules('POST', path, sign(NOW), body)).status).toBe(401)
    hub.receive('POST', HUB_PATHS.register, {}, reg)
    const out = await hub.receiveModules('POST', path, sign(NOW + 1), body)
    expect(out.status).toBe(201)
    const receipt = 'answer' in out ? out.answer.receipt : null
    expect(verifyReceipt(receipt, [TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI])).toMatchObject({ ok: true })
    expect(hub.requests.at(-1)).toMatchObject({ method: 'POST', path, status: 201, body: expect.stringMatching(/^\(\d+ bytes\)$/) })
  })
})

describe('mock hub: the module store (src/lib/module-hub/store-wire.ts)', () => {
  it('submit, decline with a reason, approve, list, detail, withdraw; every answer parses against the wire contract', async () => {
    const { hub, key, reg } = setup()
    const other = generateInstallKey()
    let at = NOW
    const call = async (method: 'GET' | 'POST' | 'DELETE', path: string, body = '', by = key) => {
      const out = await hub.receiveModules(method, path, signHubRequest({ method, path, body, installId: by.installId, privateKey: by.privateKey, now: ++at }), body)
      return { status: out.status, answer: 'answer' in out ? out.answer : null }
    }
    const register = (k: typeof key) => hub.receive('POST', HUB_PATHS.register, {}, JSON.stringify({ ...(JSON.parse(reg) as object), install_id: k.installId, public_key: k.publicKey }))
    const published = publishBody(bundleOf())
    const sha = (JSON.parse(published) as { bundle_sha256: string }).bundle_sha256
    const submit = JSON.stringify({ v: 1, module_id: 'hello', bundle_sha256: sha, publisher: 'Kindred' })

    expect((await call('GET', MODULE_STORE_PATHS.modules)).status).toBe(401)
    expect(register(key).status).toBe(201)
    expect(register(other).status).toBe(201)
    expect((await call('POST', MODULE_STORE_PATHS.submissions, submit)).status).toBe(404)
    expect((await call('POST', MODULE_HUB_PATHS.publish, published)).status).toBe(201)
    expect((await call('POST', MODULE_STORE_PATHS.submissions, submit, other)).status).toBe(404)
    expect((await call('POST', MODULE_STORE_PATHS.submissions, submit.replace('}', ',"x":1}'))).status).toBe(400)

    const first = await call('POST', MODULE_STORE_PATHS.submissions, submit)
    expect(storeSubmitAnswer.parse(first.answer).submission).toMatchObject({ module_id: 'hello', state: 'waiting', reason: null })
    expect((await call('POST', MODULE_STORE_PATHS.submissions, submit)).status).toBe(200)
    // Not approved: nobody finds it.
    expect(storeModulesAnswer.parse((await call('GET', MODULE_STORE_PATHS.modules)).answer).modules).toEqual([])
    expect((await call('GET', MODULE_STORE_PATHS.module('hello'))).status).toBe(404)
    expect(() => hub.decideSubmission('hello', 'declined')).toThrow(/reason/)

    hub.decideSubmission('hello', 'approved')
    expect(storeModulesAnswer.parse((await call('GET', MODULE_STORE_PATHS.modules, '', other)).answer).modules).toMatchObject([{ module_id: 'hello', mine: false, bundle_sha256: sha }])
    expect(storeModuleAnswer.parse((await call('GET', MODULE_STORE_PATHS.module('hello'))).answer)).toMatchObject({ module: { mine: true }, receipt: { bundleSha256: sha } })
    expect(storeSubmissionsAnswer.parse((await call('GET', MODULE_STORE_PATHS.submissions, '', other)).answer).submissions).toEqual([])

    expect((await call('DELETE', MODULE_STORE_PATHS.module('hello'), '', other)).status).toBe(403)
    expect((await call('DELETE', MODULE_STORE_PATHS.module('hello'))).status).toBe(200)
    expect((await call('GET', MODULE_STORE_PATHS.module('hello'))).status).toBe(404)
  })
})
