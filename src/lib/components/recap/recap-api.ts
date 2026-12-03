/**
 * The daily recap card's client (GET / PUT /api/recap/settings, the registry tools
 * recap.settings_get / recap.settings_set). `off`: the company switched the recap off.
 */

export type RecapSettings = {
  enabled: boolean
  sendsFrom: string
  timeZone: string | null
  timeZoneFrom: 'you' | 'company' | null
  companyTimeZone: string | null
  canSetCompanyTimeZone: boolean
  last: { day: string; status: 'pending' | 'sent' | 'empty' | 'failed'; error: string | null } | null
}

export type RecapSettingsState = { kind: 'settings'; settings: RecapSettings } | { kind: 'off' }

async function read(res: Response): Promise<RecapSettingsState> {
  const body = await res.json().catch(() => null)
  // Switched off for the company: the plugin gate answers plugin_inactive, the tool module_inactive.
  if (res.status === 409 && (body?.code === 'plugin_inactive' || body?.code === 'module_inactive')) return { kind: 'off' }
  if (!res.ok) throw new Error(body?.message ?? `The daily recap settings answered ${res.status}`)
  return { kind: 'settings', settings: body as RecapSettings }
}

export async function loadRecapSettings(): Promise<RecapSettingsState> {
  return read(await fetch('/api/recap/settings'))
}

export async function saveRecapSettings(input: { enabled?: boolean; companyTimeZone?: string }): Promise<RecapSettingsState> {
  return read(
    await fetch('/api/recap/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
}
