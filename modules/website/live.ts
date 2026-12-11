import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from './schema'
import {
  githubAppOf,
  hostingOf,
  pageActions,
  serverOf,
  type EeFailure,
  type GitHubApiFailure,
  type GitHubAppApi,
  type ModuleEe,
  type ModuleServer,
  type ToolContext,
} from 'eigen-sdk/official'
import { websiteContext } from './context'

/**
 * The website's live services, read from the bound module context at CALL time (context.ts): a tool
 * set made before the host bound the context (a composition-root spec) fails only when it reaches
 * ee, loudly, never at construction.
 */

/** Which ee failure an error is (ctx.server.eeFailureOf); a seam so tests classify their fake errors. */
export type EeFailureOf = (err: unknown) => EeFailure

/** The company's server (ctx.server): ee, the hostname-target rule, usage, pools. */
export const liveServer = (): ModuleServer => serverOf(websiteContext())

export const liveEeFailureOf: EeFailureOf = (err) => liveServer().eeFailureOf(err)

/** The box's ee, every call forwarded to ctx.server.ee() when it is made. */
export function liveEe(): ModuleEe {
  return new Proxy({} as ModuleEe, {
    get: (_target, verb) => (...args: unknown[]) =>
      (liveServer().ee() as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>)[verb](...args),
  })
}

/**
 * The hostname-target rule (ctx.server), over the ee a tool passes, and whether an error is the rule's
 * plain sentence (ctx.hosting's `target` failure).
 */
export type WebsiteTargets = Pick<ModuleServer, 'planTarget' | 'setTarget' | 'removeTarget' | 'readStatus' | 'describeShows' | 'sameShows'> & {
  isTargetFailure(err: unknown): boolean
}

export function liveTargets(): WebsiteTargets {
  return {
    planTarget: (status, host, shows) => liveServer().planTarget(status, host, shows),
    setTarget: (ee, i) => liveServer().setTarget(ee, i),
    removeTarget: (ee, i) => liveServer().removeTarget(ee, i),
    readStatus: (ee) => liveServer().readStatus(ee),
    describeShows: (s) => liveServer().describeShows(s),
    sameShows: (a, b) => liveServer().sameShows(a, b),
    isTargetFailure: (err) => hostingOf(websiteContext()).failureOf(err)?.kind === 'target',
  }
}

/** D11 (plan/phase-substrate.md): a server change is a human's own act; returns ee's commit author (ctx.hosting.requireHuman). */
export type RequireHuman = (ctx: ToolContext, tool: string, where?: string) => string

export const liveRequireHuman: RequireHuman = (ctx, tool, where) => hostingOf(websiteContext()).requireHuman(ctx, tool, where)

/**
 * A page's run of a registry tool as the signed-in owner or admin (pageActions().runAsClick, the core's
 * ownerRun): permission-checked and audited, and the click IS their approval where the mode gates it.
 */
export async function ownerRun<T>(user: { id: string }, tool: string, input: unknown): Promise<T> {
  return (await pageActions().runAsClick(user.id, tool, input)) as T
}

/** The company's GitHub App REST client (ctx.github.app), every call forwarded when it is made. */
export function liveGitHubApi(): GitHubAppApi {
  return new Proxy({} as GitHubAppApi, {
    get: (_target, verb) => (...args: unknown[]) =>
      (githubAppOf(websiteContext()).api() as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>)[verb](...args),
  })
}

/** Which GitHub API failure an error is (ctx.github.app); a seam so tests classify their fake errors. */
export type GitHubApiFailureOf = (err: unknown) => GitHubApiFailure | null

export const liveGitHubApiFailureOf: GitHubApiFailureOf = (err) => githubAppOf(websiteContext()).apiFailureOf(err)

/**
 * The website's tables on the module's own connection (ctx.data.db(), schema mod_website: schema.ts),
 * made where the query runs: loading the module touches no database.
 */
export type WebsiteDb = PostgresJsDatabase<typeof schema>

export const websiteDb = (): WebsiteDb => drizzle(websiteContext().data.db(), { schema })

/** A store's database: the handle itself, or how to get it when a query runs. */
export type WebsiteDbHandle = WebsiteDb | (() => WebsiteDb | Promise<WebsiteDb>)
