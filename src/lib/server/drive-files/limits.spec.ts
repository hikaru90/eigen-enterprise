import { describe, expect, it } from 'vitest'
import { DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_UPLOAD_BYTES, resolveMaxFileBytes, resolveMaxUploadBytes } from './limits'

describe('Drive size limits (wish 39774b9d: videos and CAD files over 500 MB)', () => {
  it('a Drive file can be 5 GB by default (uploaded in parts); one request body stays at 100 MB', () => {
    expect(DEFAULT_MAX_FILE_BYTES).toBe(5 * 1024 ** 3)
    expect(resolveMaxFileBytes({})).toBe(DEFAULT_MAX_FILE_BYTES)
    expect(resolveMaxUploadBytes({})).toBe(DEFAULT_MAX_UPLOAD_BYTES)
  })

  it('DRIVE_MAX_FILE_BYTES sets it; anything but a positive whole number is refused loud', () => {
    expect(resolveMaxFileBytes({ DRIVE_MAX_FILE_BYTES: '10737418240' })).toBe(10 * 1024 ** 3)
    expect(() => resolveMaxFileBytes({ DRIVE_MAX_FILE_BYTES: '5G' })).toThrow(/DRIVE_MAX_FILE_BYTES must be a positive whole number/)
  })

  it('the file limit is never below the request limit (a file that fits one request always fits Drive)', () => {
    expect(() => resolveMaxFileBytes({ DRIVE_MAX_FILE_BYTES: '1000', DRIVE_MAX_UPLOAD_BYTES: '2000' })).toThrow(
      /DRIVE_MAX_FILE_BYTES \(1000\) is below DRIVE_MAX_UPLOAD_BYTES \(2000\)/,
    )
  })
})
