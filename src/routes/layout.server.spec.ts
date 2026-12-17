import { describe, expect, it, vi } from 'vitest'
import { load } from './+layout.server'

const { getDbMock, findActiveVisualSetMock } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  findActiveVisualSetMock: vi.fn(),
}))

vi.mock('$lib/server/db', () => ({ getDb: getDbMock }))
vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: vi.fn().mockResolvedValue('member'),
  isAdminRole: (role: string | null) => role === 'owner' || role === 'admin',
}))
vi.mock('$lib/i18n/ui-locale', () => ({ normalizeUiLocale: (value: string) => value }))
// The rest of the runtime stays real: the author layers' labels are Paraglide messages, which read it.
vi.mock('$lib/paraglide/runtime', async (orig) => ({
  ...(await orig<typeof import('$lib/paraglide/runtime')>()),
  cookieName: 'locale',
  cookieMaxAge: 31_536_000,
}))
const { isHarnessUserMock, isActiveDemoGuestUserMock } = vi.hoisted(() => ({
  isHarnessUserMock: vi.fn(async () => false),
  isActiveDemoGuestUserMock: vi.fn(async () => false),
}))
vi.mock('$lib/server/auth/harness-account', () => ({ isHarnessUser: isHarnessUserMock }))
vi.mock('$lib/server/demo/guest-access-db', () => ({
  isActiveDemoGuestUser: isActiveDemoGuestUserMock,
}))
vi.mock('$lib/server/brand-theme/active-visual-set', () => ({
  findActiveVisualTokens: findActiveVisualSetMock,
}))
const brandFontFaceCssMock = vi.hoisted(() =>
  vi.fn(async (_cache: unknown, families: string[]) =>
    families.map((f) => `@font-face{font-family:"${f}";src:url("/fonts/brand/x/0123456789abcdef.woff2")}`).join('\n'),
  ),
)
vi.mock('$lib/server/brand-theme/font-cache', () => ({
  brandFontCache: () => ({}),
  brandFontFaceCss: brandFontFaceCssMock,
}))
type Identity = { name: string | null; logo: { sha256: string } | null }
const { companyIdentityMock } = vi.hoisted(() => ({
  companyIdentityMock: vi.fn(async (): Promise<Identity> => ({ name: null, logo: null })),
}))
const memberUiLocaleMock = vi.hoisted(() => vi.fn(async () => 'en'))
const companyLanguageMock = vi.hoisted(() => vi.fn(async (): Promise<'en' | 'de' | null> => null))
vi.mock('$lib/server/members/language-db', () => ({
  memberUiLocale: memberUiLocaleMock,
  dbLanguageStore: { getCompany: companyLanguageMock },
}))
vi.mock('$lib/server/overview/sources', () => ({ companyIdentity: companyIdentityMock }))
vi.mock('$lib/server/members/appearance', () => ({ dbAppearance: { get: vi.fn(async () => null), set: vi.fn() } }))

function makeCookies() {
  return {
    get: vi.fn(() => undefined),
    set: vi.fn(),
  }
}

describe('layout server load', () => {
  it('returns user or null', async () => {
    findActiveVisualSetMock.mockResolvedValue(null)
    getDbMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi
              .fn()
              .mockResolvedValue([{ preferredUiLocale: 'en', preferredLanguage: 'de' }]),
            then(
              onFulfilled?: (value: unknown) => unknown,
              onRejected?: (error: unknown) => unknown,
            ) {
              return Promise.resolve([]).then(onFulfilled, onRejected)
            },
          }),
        }),
      }),
      selectDistinct: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
    })

    const cookies = makeCookies()
    await expect(load({ locals: { user: { id: 'u1' } }, cookies } as never)).resolves.toEqual({
      user: { id: 'u1' },
      appearance: null,
      isAdmin: false,
      isOwner: false,
      preferredUiLocale: 'en',
      preferredLanguage: 'de',
      authorLayers: [{ key: 'user', label: 'You', kind: 'user' }],
      activeVisualSet: null,
      brandFontCss: '',
      app: { name: 'eigenEnterprise', iconVersion: null },
    })

    // Wish b8ee8878: the account's theme is handed to the first paint (hooks.server.ts).
    const { dbAppearance } = await import('$lib/server/members/appearance')
    vi.mocked(dbAppearance.get).mockResolvedValueOnce('dark')
    const locals: { user: { id: string }; appearance?: unknown } = { user: { id: 'u1' } }
    await load({ locals, cookies } as never)
    expect(locals.appearance).toBe('dark')

    // Wish 1fa4af6f: the language is the member's own choice, else the company's default.
    memberUiLocaleMock.mockResolvedValueOnce('de')
    const company = (await load({ locals: { user: { id: 'u1' } }, cookies } as never)) as { preferredUiLocale: string }
    expect(company.preferredUiLocale).toBe('de')
    expect(memberUiLocaleMock).toHaveBeenCalledWith('u1')

    await expect(load({ locals: { user: undefined }, cookies } as never)).resolves.toEqual({
      user: null,
      appearance: null,
      isAdmin: false,
      isOwner: false,
      preferredUiLocale: null,
      preferredLanguage: 'en',
      authorLayers: [],
      activeVisualSet: null,
      brandFontCss: '',
      app: { name: 'eigenEnterprise', iconVersion: null },
    })
  })

  it('the shared demo guest seat speaks the visitor’s language (their cookie), never the seat’s stored preference', async () => {
    findActiveVisualSetMock.mockResolvedValue(null)
    isActiveDemoGuestUserMock.mockResolvedValue(true)
    getDbMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([{ preferredUiLocale: 'en', preferredLanguage: 'en' }]),
            then(onFulfilled?: (value: unknown) => unknown, onRejected?: (error: unknown) => unknown) {
              return Promise.resolve([]).then(onFulfilled, onRejected)
            },
          }),
        }),
      }),
      selectDistinct: vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([]) }) }),
    })
    const cookies = { get: vi.fn(() => 'de'), set: vi.fn() }
    try {
      const result = (await load({ locals: { user: { id: 'guest' } }, cookies } as never)) as { preferredUiLocale: string }
      expect(result.preferredUiLocale).toBe('de')
      expect(cookies.set).not.toHaveBeenCalled()
    } finally {
      isActiveDemoGuestUserMock.mockResolvedValue(false)
    }
  })

  it('a demo visitor who brings no language sees the demo company’s language, not English', async () => {
    findActiveVisualSetMock.mockResolvedValue(null)
    isActiveDemoGuestUserMock.mockResolvedValue(true)
    companyLanguageMock.mockResolvedValue('de')
    getDbMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([{ preferredUiLocale: 'en', preferredLanguage: 'en' }]),
            then(onFulfilled?: (value: unknown) => unknown, onRejected?: (error: unknown) => unknown) {
              return Promise.resolve([]).then(onFulfilled, onRejected)
            },
          }),
        }),
      }),
      selectDistinct: vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([]) }) }),
    })
    const cookies = makeCookies()
    try {
      const result = (await load({ locals: { user: { id: 'guest' } }, cookies } as never)) as { preferredUiLocale: string }
      expect(result.preferredUiLocale).toBe('de')
      // The cookie carries it, so the page re-renders in German (the root layout reloads once).
      expect(cookies.set).toHaveBeenCalledWith('locale', 'de', expect.objectContaining({ path: '/' }))
      expect(memberUiLocaleMock).not.toHaveBeenCalledWith('guest')
    } finally {
      isActiveDemoGuestUserMock.mockResolvedValue(false)
      companyLanguageMock.mockResolvedValue(null)
    }
  })

  it('exposes the active visual set tokens when one is active (phase-2d M5/V9)', async () => {
    findActiveVisualSetMock.mockResolvedValue({
      id: '6a000000-0000-4000-8000-00000000000a',
      cssVars: { '--background': '#e8ede5', '--font-sans': '"Inter"' },
      darkCssVars: { '--background': '#0b0f0c' },
    })
    getDbMock.mockReturnValue({
      selectDistinct: vi.fn().mockReturnValue({
        from: vi.fn().mockResolvedValue([]),
      }),
    })

    const result = (await load({ locals: { user: undefined }, cookies: makeCookies() } as never)) as {
      activeVisualSet: { cssVars: Record<string, string>; darkCssVars: Record<string, string> } | null
    }
    expect(result.activeVisualSet).toEqual({
      cssVars: { '--background': '#e8ede5', '--font-sans': '"Inter"' },
      darkCssVars: { '--background': '#0b0f0c' },
    })
    // The set's font comes from the box itself as @font-face, never a Google stylesheet.
    expect(brandFontFaceCssMock).toHaveBeenLastCalledWith(expect.anything(), ['Inter'])
    const css = (result as unknown as { brandFontCss: string }).brandFontCss
    expect(css).toContain('url("/fonts/brand/')
    expect(css).not.toMatch(/googleapis|gstatic/)
  })

  it("carries the app's identity for the head (home-screen name, branded icons)", async () => {
    findActiveVisualSetMock.mockResolvedValue({
      id: '6a000000-0000-4000-8000-00000000000a',
      cssVars: { '--primary': '#5b2a6e', '--primary-foreground': '#ffffff', '--background': '#faf6ee' },
      darkCssVars: null,
    })
    companyIdentityMock.mockResolvedValueOnce({ name: 'Kindred', logo: null })
    getDbMock.mockReturnValue({ selectDistinct: vi.fn().mockReturnValue({ from: vi.fn().mockResolvedValue([]) }) })

    const result = (await load({ locals: { user: undefined }, cookies: makeCookies() } as never)) as {
      app: { name: string; iconVersion: string | null }
    }
    expect(result.app.name).toBe('Kindred')
    expect(result.app.iconVersion).toMatch(/^[0-9a-z]+$/)
  })

  it('links the logo icons (a new version per logo) once the company has a logo, even without a name', async () => {
    findActiveVisualSetMock.mockResolvedValue(null)
    getDbMock.mockReturnValue({ selectDistinct: vi.fn().mockReturnValue({ from: vi.fn().mockResolvedValue([]) }) })
    type Result = { app: { name: string; iconVersion: string | null } }
    const loadWith = async (identity: Identity) => {
      companyIdentityMock.mockResolvedValueOnce(identity)
      return ((await load({ locals: { user: undefined }, cookies: makeCookies() } as never)) as Result).app
    }
    const a = await loadWith({ name: null, logo: { sha256: 'a'.repeat(64) } })
    const b = await loadWith({ name: null, logo: { sha256: 'b'.repeat(64) } })
    expect(a).toMatchObject({ name: 'eigenEnterprise', iconVersion: expect.stringMatching(/^[0-9a-z]+$/) })
    expect(b.iconVersion).not.toBe(a.iconVersion)
  })

  it('propagates brand store failures loud — only "none active" resolves null', async () => {
    findActiveVisualSetMock.mockRejectedValue(new Error('db connection failed'))
    getDbMock.mockReturnValue({
      selectDistinct: vi.fn().mockReturnValue({
        from: vi.fn().mockResolvedValue([]),
      }),
    })

    await expect(load({ locals: { user: undefined }, cookies: makeCookies() } as never)).rejects.toThrow(
      /db connection failed/,
    )
  })

  it('P-5 profile gate: a person without a complete profile is redirected from a shell page to the profile step', async () => {
    findActiveVisualSetMock.mockClear()
    const user = { id: 'u9', firstName: 'Ada', lastName: 'Lovelace', avatarSha256: null }
    const url = new URL('http://localhost/messages?c=abc')
    await expect(
      load({ locals: { user }, cookies: makeCookies(), route: { id: '/(nucleus)/messages' }, url } as never),
    ).rejects.toMatchObject({ status: 303, location: '/welcome/profile?next=%2Fmessages%3Fc%3Dabc' })
    expect(isHarnessUserMock).toHaveBeenCalledWith('u9')
    expect(findActiveVisualSetMock).not.toHaveBeenCalled() // the gate runs before anything else loads
  })

  it('P-5 profile gate: the invite (passkey step) and the profile step itself are never gated', async () => {
    findActiveVisualSetMock.mockResolvedValue(null)
    getDbMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([]),
            then(onFulfilled?: (value: unknown) => unknown, onRejected?: (error: unknown) => unknown) {
              return Promise.resolve([]).then(onFulfilled, onRejected)
            },
          }),
        }),
      }),
      selectDistinct: vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([]) }) }),
    })
    const user = { id: 'u9', firstName: null, lastName: null, avatarSha256: null }
    for (const id of ['/invite', '/welcome/profile']) {
      const result = (await load({
        locals: { user },
        cookies: makeCookies(),
        route: { id },
        url: new URL(`http://localhost${id}`),
      } as never)) as { user: unknown }
      expect(result.user).toBe(user)
    }
  })
})
