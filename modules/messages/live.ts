import type { WhereDrivePort } from './presence'
import type { AttachmentPort, DriveFileInfo, MessageDto, MessagesAudit, MessagesDeps, SearchPort } from './service'
import type { Conversation, Directory } from './store'
import { liveAccessPort } from './access-port'
import { dbMessagesStore, MESSAGES_NOTIFY_CHANNEL } from './db-store'
import { MessagesHub } from './hub'
import { clearReadNotifications, notifyNewMessage, type ClearPort, type PushPort } from './notify'
import { writeVoiceSummary, type VoiceSummaryPort } from './voice-summary'

/**
 * Live wiring: the DB store over the app pool (company-level tables, no RLS),
 * the members table as directory, the access port, web push, and one hub per
 * process fed by Postgres LISTEN.
 */

let depsPromise: Promise<MessagesDeps> | null = null
let hubPromise: Promise<MessagesHub> | null = null

async function liveDirectory(): Promise<Directory> {
  const { dbMemberStore } = await import('$lib/server/members/db-store')
  const { getUserRole } = await import('$lib/server/auth/user-role')
  return {
    async listPeople() {
      const { avatarUrl, isAvatarSha } = await import('$lib/profile/profile')
      return (await dbMemberStore.listMembers()).map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        image: isAvatarSha(m.avatarSha256) ? avatarUrl(m.avatarSha256) : null,
        kind: m.kind,
      }))
    },
    async formerNames() {
      const { formerMemberNames } = await import('$lib/server/members/former')
      return formerMemberNames()
    },
    role: (userId) => getUserRole(userId),
  }
}

/** Moderation lands in kernel_events (Overview activity, audit), like access changes. */
const kernelAudit: MessagesAudit = async ({ type, principalId, payload }) => {
  const { appKernel } = await import('$lib/server/boot')
  const { emitKernelEvent } = await import('$lib/kernel/events')
  const { moduleSource } = await import('$lib/kernel/cloudevents')
  const kernel = await appKernel()
  await emitKernelEvent(kernel.eventSink, { type, principalId, source: moduleSource('messages'), payload })
}

/**
 * Attachments through the live Drive, port drive.files (plan/phase-module-releases.md §11: Drive is
 * an official module, never imported): system-made folders, uploads as the person (Drive access +
 * size limit). The folder's first grants go through the access contract ($lib/server/access); the
 * Drive service registered the folder resolver when it started. The port is looked up per call, so
 * a Drive version swap is picked up; Drive not loaded → port_unavailable, loudly.
 */
async function liveAttachmentPort(): Promise<AttachmentPort> {
  const { driveFiles } = await import('$lib/server/drive-files/port')
  const { access } = await import('$lib/server/access')
  const drive = { get: driveFiles }
  const system = { kind: 'agent', id: 'messages' } as const
  const info = (v: { id: string; name: string; mime?: string; size?: number; parentId: string | null; ownerId: string }): DriveFileInfo => {
    if (v.mime === undefined || v.size === undefined) throw new Error(`drive file ${v.id} has no mime/size`)
    return { id: v.id, name: v.name, mime: v.mime, size: v.size, folderId: v.parentId, ownerId: v.ownerId }
  }
  return {
    createSystemFolder: async (parentId, name) => (await (await drive.get()).createFolder(system, parentId, name)).id,
    async initFolderGrants(creatorId, folderId, grants) {
      await access.initializeGrants(creatorId, 'folder', folderId, grants)
    },
    async upload(actorId, folderId, file) {
      const port = await drive.get()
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
      const port = await drive.get()
      try {
        return info((await port.fileInfo({ kind: 'user', userId: actorId }, fileId)).file)
      } catch (err) {
        const code = port.errorCode(err)
        if (code === 'not_found' || code === 'forbidden') return null
        throw err
      }
    },
    async read(actorId, fileId) {
      const port = await drive.get()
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
const liveSearchPort: SearchPort = {
  async embed(userId, texts) {
    const { createThoughtEmbeddings } = await import('$lib/server/llm/embedding')
    return createThoughtEmbeddings(userId, texts, 'brain.message_search_embedding')
  },
}

/** Voice message summaries through the LLM gateway, on the company's provider, counted for the author. */
async function liveVoiceSummaryPort(): Promise<VoiceSummaryPort> {
  const { appDbAsyncLocal, withDbUser } = await import('$lib/server/db')
  return {
    async write(authorId, transcript) {
      const [{ llmChatCompletion }, { onCompanyProvider }, { assertSourceScripts }] = await Promise.all([
        import('$lib/server/llm/llm-client'),
        import('$lib/server/llm/company-provider'),
        import('$lib/server/llm/output-language'),
      ])
      return onCompanyProvider(() =>
        withDbUser(authorId, () => writeVoiceSummary({ complete: llmChatCompletion, assertScripts: assertSourceScripts }, authorId, transcript)),
      )
    },
    // Outlives the request that posted the message, so it must not use that request's connection.
    background: (run) => void appDbAsyncLocal.exit(run),
  }
}

/**
 * Drive items for presence (plan/phase-multiplayer-presence.md): may this
 * viewer open the file/folder someone has open, and its name — Drive's own
 * access check as the viewer, through port drive.files. Runs outside any
 * request's DB scope: a feed's lookups happen long after (or inside another
 * person's) request, whose reserved connection is gone by then.
 */
let whereDrive: WhereDrivePort | null = null
export async function liveWhereDrive(): Promise<WhereDrivePort> {
  if (whereDrive) return whereDrive
  const [{ driveFiles }, { appDbAsyncLocal }] = await Promise.all([import('$lib/server/drive-files/port'), import('$lib/server/db')])
  whereDrive = {
    itemName: (viewerId, kind, id) =>
      appDbAsyncLocal.exit(async () => {
        const actor = { kind: 'user', userId: viewerId } as const
        const drive = await driveFiles()
        try {
          return kind === 'drive_file' ? (await drive.fileInfo(actor, id)).file.name : (await drive.folderInfo(actor, id)).name
        } catch (err) {
          const code = drive.errorCode(err)
          if (code === 'not_found' || code === 'forbidden') return null
          throw err
        }
      }),
  }
  return whereDrive
}

export function messagesDeps(): Promise<MessagesDeps> {
  depsPromise ??= (async () => {
    const { appSql, createScopedDrizzle } = await import('$lib/server/db')
    const db = createScopedDrizzle(appSql)
    const store = dbMessagesStore(db)
    return {
      store,
      access: await liveAccessPort(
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
      directory: await liveDirectory(),
      audit: kernelAudit,
      drive: await liveAttachmentPort(),
      search: liveSearchPort,
      voiceSummary: await liveVoiceSummaryPort(),
    }
  })().catch((err) => {
    depsPromise = null
    throw err
  })
  return depsPromise
}

/** This process's hub; the first call starts LISTEN ee_messages (re-dispatching after reconnects). */
export function messagesHub(): Promise<MessagesHub> {
  hubPromise ??= (async () => {
    const hub = new MessagesHub(await messagesDeps())
    const { appSql } = await import('$lib/server/db')
    await appSql.listen(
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
 * The recipient's devices are read (and pruned) in the recipient's own RLS
 * scope: this runs inside the author's request, where push_subscription shows
 * only the author's rows — reading it there found no device and no message
 * push was ever sent (bug 87f5b9f8).
 */
const livePush: PushPort = {
  async hasSubscription(userId) {
    const { personHasPush } = await import('$lib/server/push/person')
    return personHasPush(userId)
  },
  async send(userId, payload) {
    const { pushToPerson } = await import('$lib/server/push/person')
    await pushToPerson(userId, payload)
  },
}

/** Fire-and-log: a failed push never fails the post. */
export function pushNewMessage(deps: MessagesDeps, c: Conversation, m: MessageDto): void {
  notifyNewMessage(deps, livePush, c, m).catch((err) =>
    console.error('[messages] push dispatch failed', { conversationId: c.id, err }),
  )
}

const liveClear: ClearPort = {
  async clear(userId, { tag, badge }) {
    const { pushToPerson } = await import('$lib/server/push/person')
    await pushToPerson(userId, { clear: tag, badge })
  },
}

/** Fire-and-log (wish 0c009f9c): read here, so the person's other devices close it and update the badge. */
export function pushReadElsewhere(deps: MessagesDeps, userId: string, conversationId: string): void {
  clearReadNotifications(deps, liveClear, userId, conversationId).catch((err) =>
    console.error('[messages] clearing read notifications failed', { userId, conversationId, err }),
  )
}
