import type { AgentReport } from '$lib/errors/agent-report'

/**
 * The agent half of "this workbook won't open here": the package or
 * SpreadsheetML reader refused the file's bytes in the browser. The person's
 * sentence stays `drive_sheet_cannot_open`; this tells a coding agent how to
 * reproduce it and where the reader lives.
 */
export function openErrorAgentReport(err: Error, fileId: string): AgentReport {
  return {
    attempted: `Opening workbook ${fileId} in the Drive sheet editor`,
    input: { fileId },
    code: err.name,
    cause: err.message,
    nextSteps: [
      `Fetch the file's bytes (\`ee tool run drive.read --input '{"file_id":"${fileId}"}'\`, or the person's copy) and unzip it; compare its parts with [Content_Types].xml and the _rels/*.rels relationships.`,
      'Reproduce in a unit test that builds the same package shape (src/lib/office/xlsx/test-utils/build-xlsx.ts), then fix the reader: src/lib/office/ooxml/package.ts (OPC: parts, content types, relationships) or src/lib/office/xlsx/workbook.ts (SpreadsheetML).',
      'If the file really is broken (not a valid ECMA-376 package), the reader must keep failing loud; tell the person to re-save it from Excel.',
    ],
  }
}
