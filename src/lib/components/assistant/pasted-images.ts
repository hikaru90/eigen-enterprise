/**
 * Images pasted into the assistant composer (wish 293258ad): the clipboard's image items become
 * files and go through the same attachment path as the paperclip (POST /api/assistant/attachments,
 * read by a model that reads images, vision.ts). Chosen by the item's MIME type (structure), never
 * by a name. A pasted screenshot has no useful name of its own, so it gets one by its type.
 */
export function pastedImageFiles(data: Pick<DataTransfer, 'items'> | null, now: () => Date = () => new Date()): File[] {
  if (!data) return []
  const files: File[] = []
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (!file) continue
    const ext = item.type.slice('image/'.length).split('+')[0] || 'png'
    const stamp = now().toISOString().replace(/[:.]/g, '-')
    const name = `pasted-image-${stamp}${files.length > 0 ? `-${files.length + 1}` : ''}.${ext}`
    files.push(new File([file], name, { type: item.type }))
  }
  return files
}
