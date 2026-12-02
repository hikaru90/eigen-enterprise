import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import ProfileEditor from './profile-editor.svelte'

/** Wish 7b53e519: "Take a photo" opens the camera, then the photo goes through the same crop. */

const profile = { firstName: 'Ana', lastName: 'Silva', name: 'Ana Silva', email: 'ana@example.test', image: null, complete: false }

/** A fake camera: a painted canvas as a live stream. */
function fakeCamera(): MediaStream {
  const c = document.createElement('canvas')
  c.width = 320
  c.height = 240
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#c33'
  ctx.fillRect(0, 0, 320, 240)
  return c.captureStream(10)
}

afterEach(() => vi.restoreAllMocks())

describe('profile-editor.svelte camera', () => {
  it('Take a photo shows the live camera; Capture hands the frame to the crop', async () => {
    const stream = fakeCamera()
    const getUserMedia = vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockResolvedValue(stream)
    render(ProfileEditor, { profile })
    await page.getByTestId('profile-picture-camera').click()
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'user' }, audio: false })
    await expect.element(page.getByTestId('profile-camera-preview')).toBeVisible()
    await page.getByTestId('profile-camera-capture').click()
    await expect.element(page.getByTestId('profile-crop')).toBeVisible()
    await expect.element(page.getByTestId('profile-camera-preview')).not.toBeInTheDocument()
    expect(stream.getVideoTracks().every((t) => t.readyState === 'ended')).toBe(true)
  })

  it('a refused camera says so and stops', async () => {
    vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
    render(ProfileEditor, { profile })
    await page.getByTestId('profile-picture-camera').click()
    await expect.element(page.getByTestId('profile-error')).toHaveTextContent(/camera/i)
    await expect.element(page.getByTestId('profile-camera-preview')).not.toBeInTheDocument()
  })
})
