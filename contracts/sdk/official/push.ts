/** Push notifications of an official module: to one person's devices, through the core. */
export type PushPayload = { title: string; body: string; url: string; tag: string }

export type PushResult = { sent: number; failed: number; removed: number; errors: string[] }

export type ModulePush = {
  /** null when the person has no device with notifications on. */
  toPerson(personId: string, payload: PushPayload): Promise<PushResult | null>
}
