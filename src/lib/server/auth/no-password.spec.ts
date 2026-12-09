import { describe, expect, it } from 'vitest'

/**
 * Password sign-in is off (auth.ts: `emailAndPassword.enabled: false`). This runs a real Better Auth
 * with that setting and the email-code plugin: an account that still carries a password credential
 * from before is refused at /sign-in/email but signs in by email code.
 */
describe('password sign-in is refused; email code still signs in an old password account', async () => {
  const { betterAuth } = await import('better-auth')
  const { memoryAdapter } = await import('better-auth/adapters/memory')
  const { emailOTP } = await import('better-auth/plugins/email-otp')
  const { hashPassword } = await import('better-auth/crypto')
  const memory: Record<string, Record<string, unknown>[]> = { user: [], session: [], account: [], verification: [] }
  const auth = betterAuth({
    baseURL: 'http://localhost:4173',
    secret: 'no-password-spec-secret-0123456789abcdef',
    database: memoryAdapter(memory),
    emailAndPassword: { enabled: false, requireEmailVerification: false },
    plugins: [emailOTP({ sendVerificationOTP: async () => {} })],
    logger: { disabled: true },
  })
  const now = new Date()
  memory.user.push({ id: 'u1', email: 'old@example.com', name: 'Old', emailVerified: true, createdAt: now, updatedAt: now })
  memory.account.push({
    id: 'a1', accountId: 'u1', providerId: 'credential', userId: 'u1',
    password: await hashPassword('old-password-123'), createdAt: now, updatedAt: now,
  })

  it('refuses sign-in with email + password', async () => {
    await expect(
      auth.api.signInEmail({ body: { email: 'old@example.com', password: 'old-password-123' } }),
    ).rejects.toMatchObject({ status: 'BAD_REQUEST' })
  })

  it('refuses sign-up with email + password', async () => {
    await expect(
      auth.api.signUpEmail({ body: { email: 'new@example.com', password: 'new-password-123', name: 'New' } }),
    ).rejects.toMatchObject({ status: 'BAD_REQUEST' })
    expect(memory.user.some((u) => u.email === 'new@example.com')).toBe(false)
  })

  it('signs the same account in by email code', async () => {
    const otp = await auth.api.createVerificationOTP({ body: { email: 'old@example.com', type: 'sign-in' } })
    const res = await auth.api.signInEmailOTP({ body: { email: 'old@example.com', otp } })
    expect(res.user.id).toBe('u1')
    expect(res.token).toBeTruthy()
  })
})
