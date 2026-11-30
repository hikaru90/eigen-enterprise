// The demo company as an official module (plan/phase-module-releases.md §10): built by scripts/module-build
// into modules-dist/demo/<version>/ and loaded by the core's module host at boot. It has no pages or
// endpoints. Its tables (demo guest access) stay in the core's schema. It is NOT a system module: off on
// every company until the owner switches it on. Its approval gate (seed, guest access) is on the manifest.
import type { SeedDeps } from './runner'
import type { EventSink } from '$lib/kernel/events'
import { demoManifest } from './manifest'
import { createDemoTools } from './tools'

type Ctx = { registry: SeedDeps['registry']; eventSink?: EventSink }

export default {
  manifest: demoManifest,
  // The seed drives the kernel's own registry, as the owner and each teammate.
  tools: (ctx: Ctx) => createDemoTools({ registry: () => ctx.registry, eventSink: ctx.eventSink }),
}
