import { describe, expect, it, vi } from 'vitest'
import { startOwnerDeploy } from '../../../../../../apps/deploy-runner'
import { InMemoryServiceStore } from '../../../../../../apps/store'
import { FakeEe, fakeServerDeps } from '../../../../../../apps/testing'
import { createAppTools } from '../../../../../../apps/tools'
import { InMemoryConnectedRepoStore } from '../../../../../../github/repos-store'
import { bindWebsiteTestHost } from '../../../../../../test-host'

const { holder } = vi.hoisted(() => ({
  holder: {
    llmCalls: [] as unknown[],
    llmAnswer: null as unknown,
  },
}))

vi.mock('../../../../../../page-auth', () => ({ requireAdmin: async (u: unknown) => u }))

import { POST } from './+server'

const user = { id: 'u1' }

async function setup() {
  const ee = new FakeEe()
  const repos = new InMemoryConnectedRepoStore()
  await repos.add({
    repoId: 1,
    fullName: 'heroku/node-js-getting-started',
    branch: 'main',
    htmlUrl: 'https://github.com/heroku/node-js-getting-started',
    cloneUrl: 'https://github.com/heroku/node-js-getting-started.git',
    visibility: 'public',
    authKind: 'public',
    installationId: null,
    deployKeyId: null,
    connectedBy: 'human:u1',
  })
  // The owner's click runs the tool (pageActions().runAsClick: their click is their approval, as live).
  const tools = createAppTools({
    ...fakeServerDeps(),
    ee,
    repos,
    services: new InMemoryServiceStore(),
    mintToken: async () => 'x',
    diagnoseLlm: async (input) => {
      holder.llmCalls.push(input)
      return { choices: [{ message: { content: JSON.stringify(holder.llmAnswer) } }] }
    },
  })
  bindWebsiteTestHost({ tools })
  holder.llmCalls = []
  return { ee }
}

const formContract = {
  runtime: 'node',
  nodeVersion: '22',
  install: 'npm install --omit=dev',
  build: '',
  start: 'node index.js',
  health: '/',
}

/** Deploy (and fail, when failHealth) in the background, then answer the attempt's id. */
async function failedDeploy(name: string): Promise<string> {
  const job = startOwnerDeploy(user, {
    name,
    repo: 'heroku/node-js-getting-started',
    branch: 'main',
    kind: 'web',
    contract: formContract,
  })
  await job.done
  return job.id
}

const post = (body: unknown) =>
  new Request('http://x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const call = (name: string, body: unknown) =>
  POST({ locals: { user }, params: { name }, request: post(body) } as never)

describe('POST /m/website/apps/[name]/diagnose', () => {
  it('the failed deploy goes to the LLM gateway caller and the answer comes back in plain words', async () => {
    const { ee } = await setup()
    ee.failHealth = true
    const name = 'gs-ai'
    await failedDeploy(name)
    const deployId = ee.deployRecords.at(-1)!.id
    holder.llmAnswer = {
      cause: 'The start command runs index.js, which this repo does not have.',
      fix: 'Start it with node server.js instead.',
      suggestedContractChanges: { start: 'node server.js' },
    }

    const res = await call(name, { deployId })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ...holder.llmAnswer, contractSource: 'form' })
    expect(holder.llmCalls).toHaveLength(1)
  })

  it('an answer without the expected shape is a plain 400 that says to ask again', async () => {
    const { ee } = await setup()
    ee.failHealth = true
    await failedDeploy('gs-shape')
    const deployId = ee.deployRecords.at(-1)!.id
    holder.llmAnswer = { verdict: 'no idea' }

    const res = await call('gs-shape', { deployId })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/expected shape/)
  })

  it('a deploy that did not fail has nothing to diagnose: plain words, no LLM call', async () => {
    const { ee } = await setup()
    await failedDeploy('gs-live')
    const deployId = ee.deployRecords.at(-1)!.id
    holder.llmAnswer = { cause: 'x', fix: 'y' }

    const res = await call('gs-live', { deployId })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/nothing to diagnose/)
    expect(holder.llmCalls).toEqual([])
  })

  it('an unknown deploy id maps to a plain sentence, never a raw ee error', async () => {
    await setup()
    await failedDeploy('gs-unknown')
    const res = await call('gs-unknown', { deployId: '00000000-0000-4000-8000-000000000000' })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(typeof body.error).toBe('string')
    expect(body.error).not.toMatch(/SubstrateError|urn:ee|at \w+ \(/)
  })
})
