// GitHub repos as an official module (plan/phase-module-releases.md §10, §11), on the SDK
// (plan/phase-module-repos.md): built by scripts/module-build into modules-dist/repos/<version>/ and
// loaded by the core's module host. Its page (/drive/github, inside the Drive area) is routes/; its
// tables are its own (schema.ts, adopted into mod_repos). It writes into Drive through port
// drive.source-writer, gives the orchestrator port repos.connected, and runs its 60 s sync tick from
// start()/stop(). No member lifecycle hook: none of its rows belongs to a member (the tokens are the
// company's; nothing cascaded from "user" before either).
import { defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindReposContext, reposConnectedPort, startRepos, stopRepos } from './live'
import { reposManifest } from './manifest'
import type { ReposConnectedPort } from './published/ports'
import { createReposTools } from './tools'

export default defineOfficialModule({
  manifest: reposManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindReposContext(ctx)
    return createReposTools()
  },
  ports: (ctx: OfficialModuleContext): Record<string, unknown> => {
    bindReposContext(ctx)
    const connected: ReposConnectedPort = reposConnectedPort
    return { 'repos.connected': connected }
  },
  start: (ctx: OfficialModuleContext) => startRepos(ctx),
  stop: () => stopRepos(),
})
