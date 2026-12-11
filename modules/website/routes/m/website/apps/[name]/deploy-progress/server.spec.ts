import { describe, expect, it, vi } from 'vitest'
import { deployJobs } from '../../../../../../apps/deploy-jobs'
import { startOwnerDeploy } from '../../../../../../apps/deploy-runner'
import { InMemoryServiceStore } from '../../../../../../apps/store'
import { FAKE_CRASH, FakeEe } from '../../../../../../apps/testing'
import { createAppTools } from '../../../../../../apps/tools'
import { InMemoryConnectedRepoStore } from '../../../../../../github/repos-store'
import { bindWebsiteTestHost } from '../../../../../../test-host'

const { holder } = vi.hoisted(() => ({
  holder: {
  },
}))

vi.mock('../../../../../../page-auth', () => ({ requireAdmin: async (u: unknown) => u }))

import { GET } from './+server'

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
  })
  bindWebsiteTestHost({ tools })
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

/** Start a background deploy the way the pages do and answer its job id. */
async function start(name: string): Promise<string> {
  return startOwnerDeploy(user, {
    name,
    repo: 'heroku/node-js-getting-started',
    branch: 'main',
    kind: 'web',
    contract: formContract,
  }).id
}

const get = (name: string, jobId: string) =>
  GET({
    locals: { user },
    params: { name },
    url: new URL(`http://x/m/website/apps/${name}/deploy-progress?job=${jobId}`),
  } as never)

const body = async (res: Response) => (await res.json()) as Record<string, unknown>

describe('GET /m/website/apps/[name]/deploy-progress', () => {
  it('a running deploy reports its stage at once', async () => {
    const { ee } = await setup()
    // Hold createApp so the job is still running when the page polls.
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const createApp = ee.createApp.bind(ee)
    ee.createApp = async (i) => {
      await gate
      return createApp(i)
    }
    const jobId = await start('gs-running')

    const res = await get('gs-running', jobId)
    expect(res.status).toBe(200)
    expect(await body(res)).toMatchObject({ state: 'running', stage: 'fetching', deployId: null })

    release()
    await deployJobs.get(jobId)!.done
  })

  it("a failed deploy reports the failure with ee's cause, its stage path and the log", async () => {
    const { ee } = await setup()
    ee.failHealth = true
    const jobId = await start('gs-failed')
    await deployJobs.get(jobId)!.done

    const res = await get('gs-failed', jobId)
    expect(res.status).toBe(200)
    const out = await body(res)
    expect(out).toMatchObject({
      state: 'failed',
      failedStage: 'health',
      deployId: expect.any(String),
    })
    expect(out.error).toBe(`gs-failed failed while waiting for its health check: ${FAKE_CRASH}.`)
    expect((out.lines as string[]).join('\n')).toContain('MODULE_NOT_FOUND')
    expect((out.stages as Array<{ stage: string }>).map((s) => s.stage)).toEqual([
      'fetching',
      'building',
      'starting',
      'health',
      'failed',
    ])
  })

  it('an unknown job is a plain 404, not a crash', async () => {
    await setup()
    const res = await get('gs', '00000000-0000-4000-8000-000000000000')
    expect(res.status).toBe(404)
    expect(await body(res)).toEqual({
      error: expect.stringMatching(/not running on this server/),
      agent: expect.objectContaining({
        attempted: expect.stringMatching(/^Following the deploy of/),
      }),
    })
  })

  it('another app may not follow a job that is not its own: it is a plain 404 too', async () => {
    await setup()
    const jobId = await start('gs-mine')
    const res = await get('gs-other', jobId)
    expect(res.status).toBe(404)
    expect(await body(res)).toEqual({
      error: expect.stringMatching(/not running on this server/),
      agent: expect.objectContaining({
        attempted: expect.stringMatching(/^Following the deploy of/),
      }),
    })
    await deployJobs.get(jobId)!.done
  })
})
