import type { DriveService } from './service'
import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from 'eigen-sdk/official'
import type { SheetEditor } from 'eigen-sdk/official/office/xlsx/editor'
import type { SheetOp } from 'eigen-sdk/official/office/xlsx/ops'
import type { SheetLive } from './sheet-live/service'
import { DRIVE_MODULE_ID } from './manifest'
import { DriveError } from './service'
import { openLiveAwareBook, saveLiveAwareBook, type LiveAwareSaved } from './sheet-live-helper'
import { actorOf } from './tools'

/**
 * drive.sheet_* — the Drive's spreadsheet editor as registry actions: read
 * an Excel workbook's sheets and cells (values calculated, formulas, shown
 * text, formats), write cells and number formats, and change its structure
 * (add, rename, delete sheets; insert and delete rows and columns). The same
 * operations the grid makes (src/lib/office/xlsx/ops.ts), saved the same way:
 * a new revision of the same file through the Drive service as the caller,
 * refused while someone has it open for editing, and refused — never
 * overwritten — when the file changed between reading and saving.
 *
 * Moving cells moves formulas, names, merges, links, conditional formats and
 * validations with them. What would be left in the wrong place (tables,
 * pivot tables, pictures, charts, comments) is named, and the change runs
 * only with accept_losses: true.
 */

export type DriveSheetToolDeps = { service: () => Promise<DriveService>; sheetLive?: () => Promise<SheetLive> }

export const DRIVE_ROLES = ['admin', 'member', 'agent']
/** One call reads or writes at most this many cells: more is refused (ask for a smaller range), never cut. */
export const SHEET_MAX_CELLS = 5000

export const fileId = z.string().min(1)
export const sheetName = z.string().min(1).max(31).describe('The sheet (tab) name')
export const cellRef = z.string().min(2).max(10).describe('A cell address like B3')
const cellValue = z.union([z.string(), z.number(), z.boolean(), z.null()])

const readInput = z
  .object({
    file_id: fileId,
    sheet: sheetName.optional().describe('The sheet to read; omitted: the first visible sheet'),
    range: z
      .string()
      .min(2)
      .max(30)
      .optional()
      .describe('Like A1:D20; omitted: the sheet’s used range'),
  })
  .strict()

const writeInput = z
  .object({
    file_id: fileId,
    sheet: sheetName,
    cells: z
      .array(
        z
          .object({
            ref: cellRef,
            value: cellValue
              .optional()
              .describe(
                'A number, text or true/false; null or "" clears the content (the format stays)',
              ),
            formula: z
              .string()
              .min(1)
              .max(8000)
              .optional()
              .describe('A formula in Excel’s English syntax, e.g. =SUM(B2:B9) or =Sheet2!A1*2'),
            format: z
              .string()
              .min(1)
              .max(255)
              .optional()
              .describe('A number format code, e.g. #,##0.00, 0%, yyyy-mm-dd, @ for text'),
          })
          .strict(),
      )
      .max(SHEET_MAX_CELLS)
      .optional(),
    formats: z
      .array(
        z.object({ range: z.string().min(2).max(30), format: z.string().min(1).max(255) }).strict(),
      )
      .max(100)
      .optional()
      .describe(
        'Number formats for whole ranges (e.g. { range: "B2:B40", format: "#,##0.00 [$€-407]" })',
      ),
  })
  .strict()

export const column = z
  .union([z.number().int().min(1), z.string().regex(/^[A-Za-z]{1,3}$/)])
  .describe('A column letter (C) or number from 1')
const structureChange = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_sheet'), name: sheetName }).strict(),
  z.object({ action: z.literal('rename_sheet'), sheet: sheetName, name: sheetName }).strict(),
  z.object({ action: z.literal('delete_sheet'), sheet: sheetName }).strict(),
  z
    .object({
      action: z.literal('insert_rows'),
      sheet: sheetName,
      at: z.number().int().min(1).describe('The new rows start at this row number (1 = top)'),
      count: z.number().int().min(1).max(10_000).default(1),
    })
    .strict(),
  z
    .object({
      action: z.literal('delete_rows'),
      sheet: sheetName,
      at: z.number().int().min(1).describe('The first row to delete'),
      count: z.number().int().min(1).max(10_000).default(1),
    })
    .strict(),
  z
    .object({
      action: z.literal('insert_columns'),
      sheet: sheetName,
      at: column,
      count: z.number().int().min(1).max(1000).default(1),
    })
    .strict(),
  z
    .object({
      action: z.literal('delete_columns'),
      sheet: sheetName,
      at: column,
      count: z.number().int().min(1).max(1000).default(1),
    })
    .strict(),
])
const structureInput = z
  .object({
    file_id: fileId,
    changes: z
      .array(structureChange)
      .min(1)
      .max(50)
      .describe('Applied in order, saved as one revision'),
    accept_losses: z
      .boolean()
      .optional()
      .describe(
        'Do it even when tables, pivot tables, pictures, charts or comments would be left in the wrong place (the refusal names them)',
      ),
  })
  .strict()

export type Xlsx = {
  opc: typeof import('eigen-sdk/official/office/ooxml/package')
  editor: typeof import('eigen-sdk/official/office/xlsx/editor')
  ops: typeof import('eigen-sdk/official/office/xlsx/ops')
  read: typeof import('eigen-sdk/official/office/xlsx/read')
  ref: typeof import('eigen-sdk/official/office/xlsx/ref')
  workbook: typeof import('eigen-sdk/official/office/xlsx/workbook')
  formatCells: typeof import('eigen-sdk/official/office/xlsx/format-cells')
  hyperlinks: typeof import('eigen-sdk/official/office/xlsx/hyperlinks')
  protection: typeof import('eigen-sdk/official/office/xlsx/protection')
  validation: typeof import('eigen-sdk/official/office/xlsx/validation')
  chartOps: typeof import('eigen-sdk/official/office/xlsx/chart-ops')
  chartAnchor: typeof import('eigen-sdk/official/office/xlsx/chart-anchor')
}
/** The spreadsheet code loads when a workbook is used, not with the registry. */
export async function xlsx(): Promise<Xlsx> {
  const [
    opc,
    editor,
    ops,
    read,
    ref,
    workbook,
    formatCells,
    hyperlinks,
    protection,
    validation,
    chartOps,
    chartAnchor,
  ] =
    await Promise.all([
      import('eigen-sdk/official/office/ooxml/package'),
      import('eigen-sdk/official/office/xlsx/editor'),
      import('eigen-sdk/official/office/xlsx/ops'),
      import('eigen-sdk/official/office/xlsx/read'),
      import('eigen-sdk/official/office/xlsx/ref'),
      import('eigen-sdk/official/office/xlsx/workbook'),
      import('eigen-sdk/official/office/xlsx/format-cells'),
      import('eigen-sdk/official/office/xlsx/hyperlinks'),
      import('eigen-sdk/official/office/xlsx/protection'),
      import('eigen-sdk/official/office/xlsx/validation'),
      import('eigen-sdk/official/office/xlsx/chart-ops'),
      import('eigen-sdk/official/office/xlsx/chart-anchor'),
    ])
  return {
    opc,
    editor,
    ops,
    read,
    ref,
    workbook,
    formatCells,
    hyperlinks,
    protection,
    validation,
    chartOps,
    chartAnchor,
  }
}

/** A workbook refusal (no such sheet, a formula that can't be read, losses not accepted) is the caller's to fix. */
export async function guarded<T>(lib: Xlsx, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (err instanceof lib.workbook.XlsxError || err instanceof lib.ref.XlsxRefError)
      throw new DriveError('invalid', err.message, undefined, { cause: err })
    if (err instanceof lib.opc.OpcError)
      throw new DriveError('invalid', `The workbook could not be read: ${err.message}`, undefined, {
        cause: err,
      })
    throw err
  }
}

export async function openBook(
  drive: DriveService,
  ctx: ToolContext,
  id: string,
  lib: Xlsx,
  sheetLive?: () => Promise<SheetLive>,
) {
  return openLiveAwareBook(drive, actorOf(ctx), id, lib, guarded, sheetLive)
}

export async function save(
  drive: DriveService,
  ctx: ToolContext,
  id: string,
  editor: SheetEditor,
  base: string,
): Promise<LiveAwareSaved> {
  return saveLiveAwareBook(drive, actorOf(ctx), id, editor, base)
}

export const colIndex = (lib: Xlsx, at: number | string) => {
  if (typeof at === 'number') return at - 1
  const i = lib.ref.colIndex(at)
  if (i === null) throw new DriveError('invalid', `“${at}” is not a column.`)
  return i
}

function toOp(lib: Xlsx, c: z.infer<typeof structureChange>): SheetOp {
  switch (c.action) {
    case 'add_sheet':
      return { op: 'add_sheet', name: c.name }
    case 'rename_sheet':
      return { op: 'rename_sheet', sheet: c.sheet, name: c.name }
    case 'delete_sheet':
      return { op: 'delete_sheet', sheet: c.sheet }
    case 'insert_rows':
    case 'delete_rows':
      return { op: c.action, sheet: c.sheet, at: c.at - 1, count: c.count }
    case 'insert_columns':
    case 'delete_columns':
      return { op: c.action, sheet: c.sheet, at: colIndex(lib, c.at), count: c.count }
  }
}

export const nameOf = (output: unknown) =>
  (output as { file?: { name?: string } } | undefined)?.file?.name
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function describeChange(c: z.infer<typeof structureChange>): string {
  switch (c.action) {
    case 'add_sheet':
      return `added the sheet ${c.name}`
    case 'rename_sheet':
      return `renamed ${c.sheet} to ${c.name}`
    case 'delete_sheet':
      return `deleted the sheet ${c.sheet}`
    case 'insert_rows':
      return `inserted ${plural(c.count, 'row')} in ${c.sheet}`
    case 'delete_rows':
      return `deleted ${plural(c.count, 'row')} in ${c.sheet}`
    case 'insert_columns':
      return `inserted ${plural(c.count, 'column')} in ${c.sheet}`
    case 'delete_columns':
      return `deleted ${plural(c.count, 'column')} in ${c.sheet}`
  }
}

export function createDriveSheetTools({ service, sheetLive }: DriveSheetToolDeps): ToolDescriptor[] {
  return [
    {
      name: 'drive.sheet_read',
      module: DRIVE_MODULE_ID,
      summary: `Read an Excel workbook (.xlsx) in Drive: its sheets (name, used range, hidden, protected, the AutoFilter and its filtered columns, frozen panes, charts, and counts of drawings/notes/comments/cell_images when present), whether the workbook's structure is protected, the sheet's data validations (with the filled cells that break them now: invalid_cells) and hyperlinks, and the filled cells of one sheet's range (default: the first visible sheet, its used range) with each cell's value (formulas calculated), formula, shown text, number format and look (style: bold, colours, fill, borders, alignment — only what differs from plain), plus the columns' own widths and rows' own heights there (sizes), and any charts (full details in drive.sheet_chart_list), drawings (pictures, shapes, text boxes), legacy notes, threaded comments, or in-cell images on that sheet. At most ${SHEET_MAX_CELLS} cells per call; ask for a smaller range for more. A value marked "kept" is Excel's last result for a formula this editor can't calculate.`,
      auditClass: 'read',
      permission: { roles: DRIVE_ROLES },
      inputSchema: readInput,
      handler: async (ctx, input) => {
        const i = readInput.parse(input)
        const lib = await xlsx()
        const { file, editor } = await openBook(await service(), ctx, i.file_id, lib, sheetLive)
        return guarded(lib, () => {
          const sheets = lib.read.sheetSummaries(editor)
          const sheet =
            i.sheet ??
            editor.wb.sheets().find((s) => s.kind === 'worksheet' && s.state === 'visible')?.name
          if (!sheet) {
            const chartSheet = editor.wb.sheets().find((s) => s.kind === 'chartsheet' && s.state === 'visible')
            return {
              file: { id: file.id, name: file.name },
              sheets,
              sheet: chartSheet?.name ?? null,
              range: null,
              cells: [],
              ...(chartSheet
                ? { charts: lib.chartOps.describeCharts(editor.wb, chartSheet.name) }
                : {}),
            }
          }
          const info = editor.wb.requireSheet(sheet)
          if (info.kind === 'chartsheet' && !i.range)
            return {
              file: { id: file.id, name: file.name },
              sheets,
              sheet: info.name,
              range: null,
              cells: [],
              charts: lib.chartOps.describeCharts(editor.wb, info.name),
            }
          const { range, cells } = lib.read.readCells(
            editor,
            sheet,
            i.range ?? null,
            'en',
            SHEET_MAX_CELLS,
          )
          const data = editor.wb.sheet(sheet)
          const ann = lib.read.readSheetAnnotations(editor, data.info.name)
          const wbProt = lib.protection.workbookProtectionOf(editor.wb)
          const validations = lib.validation.validationsOf(editor.wb, data.info.name)
          const hyperlinks = lib.hyperlinks.hyperlinksOf(editor.wb, data.info.name)
          const charts = lib.chartOps.describeCharts(editor.wb, data.info.name)
          const out: Record<string, unknown> = {
            file: { id: file.id, name: file.name },
            sheets,
            sheet: data.info.name,
            range,
            cells,
            sizes: lib.formatCells.sheetSizes(
              editor.wb,
              data,
              range ? lib.ref.requireRange(range) : null,
            ),
            ...(wbProt ? { workbook_protected: true } : {}),
            ...(validations.length > 0
              ? {
                  validations: validations.map((v) => ({
                    sqref: v.sqref,
                    type: v.type,
                    operator: v.operator,
                    formula1: v.formula1,
                    formula2: v.formula2,
                    items: v.items,
                    allow_blank: v.allowBlank,
                    dropdown: v.dropdown,
                    error_style: v.errorStyle,
                    input_title: v.inputTitle,
                    input_message: v.inputMessage,
                    error_title: v.errorTitle,
                    error_message: v.errorMessage,
                  })),
                  // Excel's "Circle Invalid Data": filled cells that break their rule now.
                  invalid_cells: lib.validation.invalidCells(
                    editor.wb,
                    editor.calc(),
                    data.info.name,
                    SHEET_MAX_CELLS,
                  ),
                }
              : {}),
            ...(hyperlinks.length > 0
              ? {
                  hyperlinks: hyperlinks.map((h) => ({
                    ref: h.ref,
                    target: h.target.kind === 'url' ? h.target.url : h.target.location,
                    kind: h.target.kind,
                    tooltip: h.tooltip,
                    display: h.display,
                  })),
                }
              : {}),
            ...(charts.length > 0 ? { charts } : {}),
          }
          if (ann.drawings.length > 0) out.drawings = ann.drawings
          if (ann.notes.length > 0) out.notes = ann.notes
          if (ann.comments.length > 0) out.comments = ann.comments
          if (ann.cell_images.length > 0) out.cell_images = ann.cell_images
          return out
        })
      },
    },
    {
      name: 'drive.sheet_write',
      module: DRIVE_MODULE_ID,
      summary: `Write cells of an Excel workbook (.xlsx) in Drive (file_id, sheet; cells: [{ ref: "B3", value | formula | format }], formats: [{ range, format }]): numbers, text, true/false, formulas in Excel's English syntax (=SUM(B2:B9)), number formats (#,##0.00, 0%, yyyy-mm-dd). null clears a cell's content. Cell formats, other cells and sheets stay as they are. Saved as a new revision that can be restored; the result shows the written cells as calculated. At most ${SHEET_MAX_CELLS} cells.`,
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof writeInput>, output: unknown) => {
        const name = nameOf(output)
        const n = (input.cells?.length ?? 0) + (input.formats?.length ?? 0)
        return name
          ? `Wrote ${plural(n, 'cell')} in ${input.sheet} of ${name} in Drive`
          : `Tried to write cells in file ${input.file_id} in Drive`
      },
      inputSchema: writeInput,
      permission: { roles: DRIVE_ROLES },
      handler: async (ctx, input) => {
        const i = writeInput.parse(input)
        if (!i.cells?.length && !i.formats?.length)
          throw new DriveError('invalid', 'Nothing to write: give cells or formats.')
        const drive = await service()
        const lib = await xlsx()
        const { editor, base } = await openBook(drive, ctx, i.file_id, lib, sheetLive)
        await guarded(lib, () => {
          if (i.cells?.length) editor.apply({ op: 'set_cells', sheet: i.sheet, cells: i.cells })
          for (const f of i.formats ?? [])
            editor.apply({ op: 'set_format', sheet: i.sheet, range: f.range, format: f.format })
        })
        const saved = await save(drive, ctx, i.file_id, editor, base)
        const written = new Set((i.cells ?? []).map((c) => c.ref.toUpperCase().replace(/\$/g, '')))
        const { cells } = await guarded(lib, () =>
          lib.read.readCells(editor, i.sheet, null, 'en', Number.MAX_SAFE_INTEGER),
        )
        return { ...saved, cells: cells.filter((c) => written.has(c.ref)) }
      },
    },
    {
      name: 'drive.sheet_structure',
      module: DRIVE_MODULE_ID,
      summary:
        'Change the structure of an Excel workbook (.xlsx) in Drive (file_id; changes in order: add_sheet { name }, rename_sheet { sheet, name }, delete_sheet { sheet }, insert_rows / delete_rows { sheet, at: row number, count }, insert_columns / delete_columns { sheet, at: column letter or number, count }). Formulas, names, merges, links and conditional formats follow moved cells; formulas that read a deleted sheet or deleted cells show #REF! as in Excel. When tables, pivot tables, pictures, charts or comments would be left in the wrong place the call is refused and names them; accept_losses: true does it anyway. Saved as one new revision that can be restored.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof structureInput>, output: unknown) => {
        const name = nameOf(output)
        const what = input.changes.map(describeChange).join(', ')
        return name
          ? `Changed ${name} in Drive: ${what}`
          : `Tried to change the sheets of file ${input.file_id} in Drive`
      },
      inputSchema: structureInput,
      permission: { roles: DRIVE_ROLES },
      handler: async (ctx, input) => {
        const i = structureInput.parse(input)
        const drive = await service()
        const lib = await xlsx()
        const { editor, base } = await openBook(drive, ctx, i.file_id, lib, sheetLive)
        const accepted: string[] = []
        await guarded(lib, () => {
          for (const c of i.changes) {
            const op = toOp(lib, c)
            const losses = editor.losses(op)
            if (losses.length > 0 && !i.accept_losses) throw new lib.ops.XlsxLossError(losses)
            accepted.push(...losses.map(lib.ops.describeLoss))
            editor.apply(op, { acceptLosses: true })
          }
        })
        const saved = await save(drive, ctx, i.file_id, editor, base)
        return { ...saved, sheets: lib.read.sheetSummaries(editor), warnings: accepted }
      },
    },
  ]
}
