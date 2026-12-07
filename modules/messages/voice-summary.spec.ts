import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertSourceScripts } from '$lib/server/llm/output-language'
import { createChannel, deleteMessage, editMessage, listMessages, listThread, postMessage, uploadAttachments } from './service'
import { depthFixture } from './test-fixtures'
import { VOICE_SUMMARY_MIN_CHARS, writeVoiceSummary } from './voice-summary'

/** A voice message's summary: written behind the post, kept with the message, never in its way. */

const LONG = 'Wir verschieben das Treffen auf Donnerstag um drei. '.repeat(10).trim()
const clip = { name: 'Voice message.webm', mime: 'audio/webm', bytes: new Uint8Array([1, 2, 3]) }

async function setup(write: (authorId: string, text: string) => Promise<string> = async () => 'Treffen jetzt Donnerstag um drei.') {
  const f = depthFixture()
  const jobs: Promise<void>[] = []
  const spy = vi.fn(write)
  f.deps.voiceSummary = { write: spy, background: (run) => void jobs.push(run()) }
  const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
  const voice = async (body: string) => {
    const { uploaded } = await uploadAttachments(f.deps, 'bea', ch.id, [clip])
    return (await postMessage(f.deps, 'bea', ch.id, body, { voiceClips: [{ fileId: uploaded[0].fileId, durationMs: 60_000 }] })).message
  }
  const listed = async (id: string) => (await listMessages(f.deps, 'carl', ch.id)).messages.find((m) => m.id === id)!
  return { ...f, ch, voice, listed, write: spy, done: () => Promise.all(jobs) }
}

afterEach(() => vi.restoreAllMocks())

describe('voice message summaries', () => {
  it('the post answers with the transcript at once; the summary follows, live and in every read', async () => {
    let finish: (s: string) => void = () => {}
    const s = await setup(() => new Promise((r) => (finish = r)))
    const posted = await s.voice(LONG)
    expect(posted).toMatchObject({ body: LONG, voiceSummary: null })
    await vi.waitFor(() => expect(s.write).toHaveBeenCalledWith('bea', LONG))
    const before = s.store.events.length
    finish(' Treffen jetzt Donnerstag um drei. ')
    await s.done()
    expect(await s.listed(posted.id)).toMatchObject({ body: LONG, voiceSummary: 'Treffen jetzt Donnerstag um drei.', editedAt: null })
    expect((await listThread(s.deps, 'carl', posted.id)).parent.voiceSummary).toBe('Treffen jetzt Donnerstag um drei.')
    expect(s.store.events.slice(before)).toMatchObject([{ kind: 'message.edited', messageId: posted.id }])
  })

  it('a short transcript, and a long typed message, get none', async () => {
    const s = await setup()
    await s.voice('x'.repeat(VOICE_SUMMARY_MIN_CHARS))
    await postMessage(s.deps, 'bea', s.ch.id, LONG)
    await s.done()
    expect(s.write).not.toHaveBeenCalled()
  })

  it('a failed or empty summary is logged without the text and leaves the transcript', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const write of [async () => Promise.reject(new Error('provider down')), async () => '  ']) {
      const s = await setup(write)
      const posted = await s.voice(LONG)
      await s.done()
      expect(await s.listed(posted.id)).toMatchObject({ body: LONG, voiceSummary: null })
    }
    expect(log).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(log.mock.calls)).not.toContain('Donnerstag')
  })

  it('an edited text gets a new summary; the old text’s late one is never stored', async () => {
    const answers: Array<(s: string) => void> = []
    const s = await setup(() => new Promise((r) => void answers.push(r)))
    const posted = await s.voice(LONG)
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    await editMessage(s.deps, 'bea', posted.id, `${LONG} Doch Freitag.`)
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]!('Freitag.')
    answers[0]!('Donnerstag.')
    await s.done()
    expect((await s.listed(posted.id)).voiceSummary).toBe('Freitag.')
  })

  it('a deleted message shows no summary', async () => {
    const s = await setup()
    const posted = await s.voice(LONG)
    await s.done()
    await deleteMessage(s.deps, 'bea', posted.id)
    expect((await s.listed(posted.id)).voiceSummary).toBeNull()
  })

  it('goes through the gateway as private text, and refuses a script the message does not use', async () => {
    const complete = vi.fn(async (_input: unknown): Promise<unknown> => ({ choices: [{ message: { content: ' Kurz. ' } }] }))
    const llm = { complete, assertScripts: assertSourceScripts }
    expect(await writeVoiceSummary(llm, 'bea', LONG)).toBe('Kurz.')
    expect(complete.mock.calls[0]![0]).toMatchObject({ userId: 'bea', task: 'speech.voice_message_summary', contentOrigin: 'memory' })
    complete.mockResolvedValueOnce({ choices: [{ message: { content: 'Treffen 会议' } }] })
    await expect(writeVoiceSummary(llm, 'bea', LONG)).rejects.toThrow(/Han/)
    complete.mockResolvedValueOnce({ choices: [] })
    await expect(writeVoiceSummary(llm, 'bea', LONG)).rejects.toThrow(/no voice message summary/)
  })
})
