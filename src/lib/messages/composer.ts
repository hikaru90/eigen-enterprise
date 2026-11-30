/**
 * A Drive folder the composer offers for attachments: the wire format of /api/messages/drive-folders
 * (Drive's endpoint, read by Messages' composer). Core, so neither module imports the other.
 */
export type DriveFolderOption = {
  id: string
  name: string
  pathLabel: string
  href: string
}
