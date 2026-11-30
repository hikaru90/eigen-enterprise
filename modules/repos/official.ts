// GitHub repos as an official module (plan/phase-module-releases.md §10, §11): built by
// scripts/module-build into modules-dist/repos/<version>/ and loaded by the core's module host.
// Its page (/drive/github, inside the Drive area) is routes/; its tables stay in the core schema
// (src/lib/server/db/repos.schema.ts). It writes into Drive through port drive.source-writer, gives
// the orchestrator port repos.connected, and runs its 60 s sync tick from start()/stop().
import type { OfficialModuleContext } from '$lib/module-host/context'
import { bindReposContext, reposConnectedPort, startRepos, stopRepos } from './live'
import { reposManifest } from './manifest'
import { createReposTools } from './tools'

export default {
  manifest: reposManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindReposContext(ctx)
    return createReposTools()
  },
  ports: (ctx: OfficialModuleContext) => {
    bindReposContext(ctx)
    return { 'repos.connected': reposConnectedPort }
  },
  start: (ctx: OfficialModuleContext) => startRepos(ctx),
  stop: () => stopRepos(),
}
