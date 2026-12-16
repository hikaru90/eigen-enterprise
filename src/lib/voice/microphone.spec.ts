import { describe, expect, it, vi } from 'vitest'
import { DEVICES_KEY, type DeviceInfo } from '$lib/calls/devices'
import { ChosenMicrophoneUnavailable, MICROPHONE_LABEL_KEY, NoMicrophoneListed, chosenMicrophoneMessage, openMicrophone, type MicrophoneDeps } from './microphone'

/**
 * Voice paths (dictation, voice messages, the voice input button) open the microphone the
 * person chose once for this browser — the same choice calls use (`ee.calls.devices`).
 */

const stream = { getTracks: () => [] } as unknown as MediaStream

function storage(remembered: Record<string, string> | null) {
  return {
    getItem: (k: string) => (k === DEVICES_KEY && remembered ? JSON.stringify(remembered) : null),
    setItem: vi.fn(),
  }
}

function deps(over: Partial<MicrophoneDeps> = {}): MicrophoneDeps & { getUserMedia: ReturnType<typeof vi.fn> } {
  return {
    getUserMedia: vi.fn(async () => stream),
    enumerateDevices: vi.fn(async (): Promise<DeviceInfo[]> => []),
    storage: storage(null),
    ...over,
  } as MicrophoneDeps & { getUserMedia: ReturnType<typeof vi.fn> }
}

const domError = (name: string) => Object.assign(new Error(name), { name })

describe('openMicrophone', () => {
  it('nothing chosen: the browser default microphone', async () => {
    const d = deps()
    await expect(openMicrophone(d)).resolves.toEqual({ stream, staleChoiceCleared: false })
    expect(d.getUserMedia).toHaveBeenCalledWith({ audio: true })
  })

  it('no storage in this browser: nothing chosen, the browser default', async () => {
    const d = deps({ storage: null })
    await openMicrophone(d)
    expect(d.getUserMedia).toHaveBeenCalledWith({ audio: true })
  })

  it('a chosen microphone: exactly that device', async () => {
    const d = deps({ storage: storage({ audioinput: 'mic-2' }) })
    await openMicrophone(d)
    expect(d.getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'mic-2' } } })
    expect(d.getUserMedia).toHaveBeenCalledTimes(1)
  })

  it.each(['OverconstrainedError', 'NotFoundError'])(
    'the chosen microphone is no longer listed (%s): a stale choice — cleared, the default records, the caller is told',
    async (name) => {
      const store = storage({ audioinput: 'mic-2', audiooutput: 'spk-1' })
      const d = deps({
        storage: store,
        getUserMedia: vi
          .fn()
          .mockRejectedValueOnce(domError(name))
          .mockResolvedValueOnce(stream),
        enumerateDevices: vi.fn(async () => [{ kind: 'audioinput' as const, deviceId: 'mic-9', label: 'Built-in' }]),
      })
      await expect(openMicrophone(d)).resolves.toEqual({ stream, staleChoiceCleared: true })
      expect(d.getUserMedia).toHaveBeenNthCalledWith(2, { audio: true })
      expect(store.setItem).toHaveBeenCalledWith(DEVICES_KEY, JSON.stringify({ audiooutput: 'spk-1' }))
    },
  )

  it('wish 8ae3aec6: the chosen id rotated but the same-named microphone is listed — the choice follows it, that device records', async () => {
    const setItem = vi.fn()
    const store = {
      getItem: (k: string) =>
        k === DEVICES_KEY ? JSON.stringify({ audioinput: 'old-id' }) : k === MICROPHONE_LABEL_KEY ? 'USB Mic' : null,
      setItem,
    }
    const d = deps({
      storage: store,
      getUserMedia: vi.fn().mockRejectedValueOnce(domError('OverconstrainedError')).mockResolvedValue(stream),
      enumerateDevices: vi.fn(async () => [
        { kind: 'audioinput' as const, deviceId: 'builtin', label: 'Built-in' },
        { kind: 'audioinput' as const, deviceId: 'new-id', label: 'USB Mic' },
      ]),
    })
    await expect(openMicrophone(d)).resolves.toEqual({ stream, staleChoiceCleared: false })
    expect(d.getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'new-id' } } })
    expect(setItem).toHaveBeenCalledWith(DEVICES_KEY, JSON.stringify({ audioinput: 'new-id' }))
  })

  it('the chosen microphone is still listed but will not open: an explicit error naming it, nothing recorded', async () => {
    const stop = vi.fn()
    const other = { getTracks: () => [{ stop }] } as unknown as MediaStream
    const store = storage({ audioinput: 'mic-2' })
    const d = deps({
      storage: store,
      getUserMedia: vi.fn().mockRejectedValueOnce(domError('OverconstrainedError')).mockResolvedValueOnce(other),
      enumerateDevices: vi.fn(async () => [{ kind: 'audioinput' as const, deviceId: 'mic-2', label: 'USB Headset' }]),
    })
    const err = await openMicrophone(d).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ChosenMicrophoneUnavailable)
    expect((err as ChosenMicrophoneUnavailable).label).toBe('USB Headset')
    expect((err as Error).message).toBe(chosenMicrophoneMessage('USB Headset'))
    expect(stop).toHaveBeenCalled()
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('no microphone listed: the choice is kept and the error says no microphone is there (not "chosen unavailable")', async () => {
    const store = storage({ audioinput: 'mic-2' })
    const d = deps({
      storage: store,
      getUserMedia: vi.fn().mockRejectedValueOnce(domError('NotFoundError')).mockResolvedValueOnce(stream),
      enumerateDevices: vi.fn(async () => [{ kind: 'audioinput' as const, deviceId: '', label: '' }]),
    })
    const err = (await openMicrophone(d).catch((e: unknown) => e)) as NoMicrophoneListed
    expect(err).toBeInstanceOf(NoMicrophoneListed)
    expect(err).not.toBeInstanceOf(ChosenMicrophoneUnavailable)
    expect((err.cause as Error).name).toBe('NotFoundError')
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('chosen microphone gone and no microphone at all: the browser error as it is', async () => {
    const none = domError('NotFoundError')
    const d = deps({
      storage: storage({ audioinput: 'mic-2' }),
      getUserMedia: vi.fn().mockRejectedValueOnce(domError('OverconstrainedError')).mockRejectedValueOnce(none),
    })
    await expect(openMicrophone(d)).rejects.toBe(none)
  })

  it('a denied permission stays what it is (not a chosen-device problem)', async () => {
    const denied = domError('NotAllowedError')
    const d = deps({
      storage: storage({ audioinput: 'mic-2' }),
      getUserMedia: vi.fn(async () => {
        throw denied
      }),
    })
    await expect(openMicrophone(d)).rejects.toBe(denied)
  })

  it('nothing chosen and no microphone: the browser error as it is', async () => {
    const gone = domError('NotFoundError')
    const d = deps({
      getUserMedia: vi.fn(async () => {
        throw gone
      }),
    })
    await expect(openMicrophone(d)).rejects.toBe(gone)
  })
})

describe('chosenMicrophoneMessage', () => {
  it('names the device and where to choose another', () => {
    expect(chosenMicrophoneMessage('USB Headset')).toBe(
      'The chosen microphone (USB Headset) is not available. Choose another under Audio devices in the settings menu.',
    )
    expect(chosenMicrophoneMessage(null)).toBe(
      'The chosen microphone could not be checked. Choose another under Audio devices in the settings menu.',
    )
  })
})
