import { describe, expect, it } from 'vitest'
import { OpcError } from 'eigen-sdk/official/office/ooxml/package'
import { openErrorAgentReport } from './open-error'

describe('workbook open failure: agent report', () => {
  it('names the file, the error class and where the reader lives', () => {
    const report = openErrorAgentReport(new OpcError('/x.bin has no content type in [Content_Types].xml.'), 'file-123')
    expect(report.attempted).toBe('Opening workbook file-123 in the Drive sheet editor')
    expect(report.code).toBe('OpcError')
    expect(report.input).toEqual({ fileId: 'file-123' })
    expect(report.cause).toBe('/x.bin has no content type in [Content_Types].xml.')
    expect(report.nextSteps.join('\n')).toContain('src/lib/office/ooxml/package.ts')
  })
})
