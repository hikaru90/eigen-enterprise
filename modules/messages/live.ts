import type { OfficialModuleContext } from 'eigen-sdk/official'
import type { WhereDrivePort } from './presence'
import type { AttachmentPort, ChatImagePort, DriveFileInfo, MessageDto, MessagesAudit, MessagesDeps, SearchPort } from './service'
import type { Conversation, Directory } from './store'
import type { DriveFilesPort } from './drive-port'
import { drizzle } from 'drizzle-orm/postgres-js'
import { accessOf, assertSourceScripts, auditOf, authOf, backgroundOf, chatImagesOf, directoryOf, embeddingsOf } from 'eigen-sdk/official'
import { liveAccessPort } from './access-port'
import { messagesContext } from './context'
import { dbMessagesStore, MESSAGES_NOTIFY_CHANNEL, type MessagesDb } from './db-store'
import { MessagesHub } from './hub'
import { clearReadNotifications, notifyNewMessage, type ClearPort, type PushPort } from './notify'
import * as schema from './schema'
import { writeVoiceSummary, type VoiceSummaryPort } from './voice-summary'

/**
 * Live wiring, all through the SDK context the core's module host injects (plan/phase-module-repos.md
 * R1, R3): the tables on the module's own connection (ctx.data.db(), schema mod_messages; no RLS, the
 * service decides who sees what), the members as directory, the access contract, Drive through its
 * port drive.files, web push, the gateway's models, and one hub per process fed by Postgres LISTEN.
 * Imported lazily, so loading the module touches no database.
 */

let depsPromise: Promise<MessagesDeps> | null = null
let hubPromise: Promise<MessagesHub> | null = null

const db = (ctx: OfficialModuleContext): MessagesDb => drizzle(ctx.data.db(), { schema })

function liveDirectory(ctx: OfficialModuleContext): Directory {
  const dir = directoryOf(ctx)
  return {
    listPeople: () => dir.members(),
    formerNames: () => dir.formerMemberNames(),
    formerLabel: () => dir.formerMemberLabel(),
    role: (userId) => authOf(ctx).roleOf(userId),
  }
}

/** Moderation lands in kernel_events (Overview activity, audit), like access changes. */
function liveAudit(ctx: OfficialModuleContext): MessagesAudit {
  const audit = auditOf(ctx)
  return ({ type, principalId, payload }) => audit.emit({ type, principalId, payload })
}

/** Drive's port drive.files, looked up per call (a Drive version swap is picked up; Drive not loaded → port_unavailable, loudly). */
const driveFiles = (ctx: OfficialModuleContext) => ctx.ports.get<DriveFilesPort>('drive.files')

/**
 * Attachments through the live Drive, port drive.files (plan/phase-module-releases.md §11: Drive is
 * an official module, never imported): system-made folders, uploads as the person (Drive access +
 * size limit). The folder's first grants go through the access contract (ctx.access); the Drive
 * service registered the folder resolver when it started.
 */
function liveAttachmentPort(ctx: OfficialModuleContext): AttachmentPort {
  const access = accessOf(ctx)
  const system = { kind: 'agent', id: 'messages' } as const
  const info = (v: { id: string; name: string; mime?: string; size?: number; parentId: string | null; ownerId: string }): DriveFileInfo => {
    if (v.mime === undefined || v.size === undefined) throw new Error(`drive file ${v.id} has no mime/size`)
    return { id: v.id, name: v.name, mime: v.mime, size: v.size, folderId: v.parentId, ownerId: v.ownerId }
  }
  return {
    createSystemFolder: async (parentId, name) => (await (await driveFiles(ctx)).createFolder(system, parentId, name)).id,
    async initFolderGrants(creatorId, folderId, grants) {
      await access.initializeGrants(creatorId, 'folder', folderId, grants)
    },
    async upload(actorId, folderId, file) {
      const port = await driveFiles(ctx)
      try {
        return { ok: true, file: info(await port.upload({ kind: 'user', userId: actorId }, folderId, file)) }
      } catch (err) {
        // Size/name problems are per file, in the Drive's own words; access refusals stay failures.
        const code = port.errorCode(err)
        if (code === 'too_large' || code === 'invalid') return { ok: false, error: (err as Error).message }
        throw err
      }
    },
    async fileInfo(actorId, fileId) {
      const port = await driveFiles(ctx)
      try {
        return info((await port.fileInfo({ kind: 'user', userId: actorId }, fileId)).file)
      } catch (err) {
        const code = port.errorCode(err)
        if (code === 'not_found' || code === 'forbidden') return null
        throw err
      }
    },
    async read(actorId, fileId) {
      const port = await driveFiles(ctx)
      try {
        const { file, bytes } = await port.readFile({ kind: 'user', userId: actorId }, fileId)
        return { mime: file.mime, bytes }
      } catch (err) {
        const code = port.errorCode(err)
        if (code === 'not_found' || code === 'forbidden') return null
        throw err
      }
    },
  }
}

/** Message search embeddings through the LLM gateway, counted against the person searching. */
function liveSearchPort(ctx: OfficialModuleContext): SearchPort {
  return { embed: (userId, texts) => embeddingsOf(ctx).embed(userId, texts, 'brain.message_search_embedding') }
}

/** Chat images: the core's compression (sharp stays core). */
function liveImages(ctx: OfficialModuleContext): ChatImagePort {
  return { compress: (file) => chatImagesOf(ctx).compress(file) }
}

/** Voice message summaries through the LLM gateway, on the company's provider, counted for the author. */
function liveVoiceSummaryPort(ctx: OfficialModuleContext): VoiceSummaryPort {
  return {
    write: (authorId, transcript) =>
      ctx.llm.onCompanyProvider(() =>
        ctx.people.asPerson(authorId, () =>
          writeVoiceSummary({ complete: (input) => ctx.llm.chat(input), assertScripts: assertSourceScripts }, authorId, transcript),
        ),
      ),
    // Outlives the request that posted the message, so it must not use that request's connection.
    background: (run) => void backgroundOf(ctx).outsideRequest(run),
  }
}

/**
 * Drive items for presence (plan/phase-multiplayer-presence.md): may this viewer open the
 * file/folder someone has open, and its name — Drive's own access check as the viewer, through
 * port drive.files. Runs outside any request's DB scope: a feed's lookups happen long after (or
 * inside another person's) request, whose reserved connection is gone by then.
 */
export function liveWhereDrive(ctx: OfficialModuleContext = messagesContext()): WhereDrivePort {
  return {
    itemName: (viewerId, kind, id) =>
      backgroundOf(ctx).outsideRequest(async () => {
        const actor = { kind: 'user', userId: viewerId } as const
        const drive = await driveFiles(ctx)
        try {
          return kind === 'drive_file' ? (await drive.fileInfo(actor, id)).file.name : (await drive.folderInfo(actor, id)).name
        } catch (err) {
          const code = drive.errorCode(err)
          if (code === 'not_found' || code === 'forbidden') return null
          throw err
        }
      }),
  }
}

export function messagesDeps(ctx: OfficialModuleContext = messagesContext()): Promise<MessagesDeps> {
  depsPromise ??= (async () => {
    const store = dbMessagesStore(db(ctx))
    return {
      store,
      access: await liveAccessPort(
        accessOf(ctx),
        directoryOf(ctx),
        async (id) => {
          const { isId } = await import('./service')
          if (!isId(id)) return false
          const c = await store.getConversation(id)
          return c?.kind === 'channel'
        },
        // The same answer for many ids in one read: the channels among them.
        async (ids) => {
          const wanted = new Set(ids)
          return new Set((await store.listChannels()).filter((c) => wanted.has(c.id)).map((c) => c.id))
        },
      ),
      directory: liveDirectory(ctx),
      audit: liveAudit(ctx),
      drive: liveAttachmentPort(ctx),
      images: liveImages(ctx),
      search: liveSearchPort(ctx),
      voiceSummary: liveVoiceSummaryPort(ctx),
    }
  })().catch((err) => {
    depsPromise = null
    throw err
  })
  return depsPromise
}

/** This process's hub; the first call starts LISTEN ee_messages (re-dispatching after reconnects). */
export function messagesHub(ctx: OfficialModuleContext = messagesContext()): Promise<MessagesHub> {
  hubPromise ??= (async () => {
    const hub = new MessagesHub(await messagesDeps(ctx))
    await ctx.data.db().listen(
      MESSAGES_NOTIFY_CHANNEL,
      (payload) => {
        const id = Number(payload)
        if (!Number.isSafeInteger(id)) {
          console.error('[messages] ignoring malformed notify payload', payload)
          return
        }
        hub.dispatch(id).catch((err) => console.error('[messages] dispatch failed', { id, err }))
      },
      () => {
        hub.resync().catch((err) => console.error('[messages] resync after LISTEN reconnect failed', err))
      },
    )
    return hub
  })().catch((err) => {
    hubPromise = null
    throw err
  })
  return hubPromise
}

/**
 * The recipient's devices are read (and pruned) in the recipient's own scope by the core's push
 * (ctx.push): this runs inside the author's request, where the author's scope found no device and
 * no message push was ever sent (bug 87f5b9f8).
 */
function livePush(ctx: OfficialModuleContext): PushPort & ClearPort {
  return {
    hasSubscription: (userId) => ctx.push.hasDevice(userId),
    async send(userId, payload) {
      await ctx.push.toPerson(userId, payload)
    },
    clear: (userId, { tag, badge }) => ctx.push.clear(userId, { tag, badge }),
  }
}

/** Fire-and-log: a failed push never fails the post. */
export function pushNewMessage(deps: MessagesDeps, c: Conversation, m: MessageDto, ctx: OfficialModuleContext = messagesContext()): void {
  notifyNewMessage(deps, livePush(ctx), c, m).catch((err) =>
    console.error('[messages] push dispatch failed', { conversationId: c.id, err }),
  )
}

/** Fire-and-log (wish 0c009f9c): read here, so the person's other devices close it and update the badge. */
export function pushReadElsewhere(deps: MessagesDeps, userId: string, conversationId: string, ctx: OfficialModuleContext = messagesContext()): void {
  clearReadNotifications(deps, livePush(ctx), userId, conversationId).catch((err) =>
    console.error('[messages] clearing read notifications failed', { userId, conversationId, err }),
  )
}
