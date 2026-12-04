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

/**
 * A Drive file the composer offers to share as a link (Contribute 80e2808a): the wire format of
 * /api/messages/drive-files (Drive's endpoint, read by Messages' composer).
 */
export type DriveFileOption = {
  id: string
  name: string
  mime: string
  pathLabel: string
  href: string
}
