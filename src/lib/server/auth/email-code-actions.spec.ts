import { describe, expect, it, vi } from 'vitest'

const { sendVerificationOTPMock, signInEmailOTPMock } = vi.hoisted(() => ({
  sendVerificationOTPMock: vi.fn(),
  signInEmailOTPMock: vi.fn(),
}))
vi.mock('$lib/server/auth', () => ({
  auth: {
    api: { sendVerificationOTP: sendVerificationOTPMock, signInEmailOTP: signInEmailOTPMock },
  },
}))
const { signInRefusalMock } = vi.hoisted(() => ({
  signInRefusalMock: vi.fn(async (_email: string): Promise<string | null> => null),
}))
vi.mock('./unclaimed', () => ({ signInRefusal: signInRefusalMock }))

const { requestCode, verifyCode } = await import('./email-code-actions')
const { recordDeliveryFailure } = await import('./deliver-code')

const event = (fields: Record<string, string>) =>
  ({
    request: new Request('http://localhost/x', {
      method: 'POST',
      body: new URLSearchParams(fields),
    }),
  }) as never

describe('requestCode', () => {
  it('emails a sign-in code and moves to the code step', async () => {
    sendVerificationOTPMock.mockResolvedValue({ success: true })
    const out = await requestCode(event({ email: ' Owner@Kindred.Test ' }), { requireTerms: false })
    expect(sendVerificationOTPMock).toHaveBeenCalledWith({
      body: { email: 'owner@kindred.test', type: 'sign-in' },
    })
    expect(out).toEqual({
      step: 'code',
      email: 'owner@kindred.test',
      notice: 'We sent a 6-digit code to owner@kindred.test.',
    })
  })

  it('"to my backup address": the same code call, run in the backup scope; the answer never says whether one is set (Contribute 979cad5c)', async () => {
    const { backupDeliveryScope } = await import('./backup-delivery')
    let scoped: unknown = 'not called'
    sendVerificationOTPMock.mockImplementation(async () => {
      scoped = backupDeliveryScope.getStore()
      return { success: true }
    })
    const out = await requestCode(event({ email: 'Owner@Kindred.Test', to: 'backup' }), { requireTerms: false })
    expect(sendVerificationOTPMock).toHaveBeenCalledWith({ body: { email: 'owner@kindred.test', type: 'sign-in' } })
    expect(scoped).toEqual({ email: 'owner@kindred.test' })
    expect(out).toEqual({
      step: 'code',
      email: 'owner@kindred.test',
      backup: true,
      notice: 'If owner@kindred.test has a confirmed backup email address, we sent the 6-digit code there.',
    })
    // Without the choice: no scope.
    await requestCode(event({ email: 'owner@kindred.test' }), { requireTerms: false })
    expect(scoped).toBeUndefined()
    sendVerificationOTPMock.mockReset()
  })

  it('signup requires accepting the terms before any email is sent', async () => {
    sendVerificationOTPMock.mockClear()
    const out = (await requestCode(event({ email: 'a@b.co' }), { requireTerms: true })) as {
      status: number
      data: { message: string }
    }
    expect(out.status).toBe(400)
    expect(out.data.message).toMatch(/Terms of Service/)
    expect(sendVerificationOTPMock).not.toHaveBeenCalled()
  })

  it('rejects an invalid email', async () => {
    const out = (await requestCode(event({ email: 'nope' }), { requireTerms: false })) as {
      status: number
      data: { message: string }
    }
    expect(out.status).toBe(400)
    expect(out.data.message).toBe('Invalid email address')
  })

  it('surfaces a delivery failure instead of pretending a code was sent', async () => {
    sendVerificationOTPMock.mockRejectedValue(
      new Error('Email delivery is not configured on this server'),
    )
    const out = (await requestCode(event({ email: 'a@b.co' }), { requireTerms: false })) as {
      status: number
      data: { step: string; message: string }
    }
    expect(out.status).toBe(503)
    expect(out.data).toMatchObject({
      step: 'email',
      message: 'Email delivery is not configured on this server',
    })
    // Signed-out surface: the agent half has the code but no cause text, no input and no address.
    const agent = (out.data as unknown as { agent: Record<string, unknown> }).agent
    expect(agent).toMatchObject({ code: 'Error' })
    expect(agent).not.toHaveProperty('cause')
    expect(agent).not.toHaveProperty('input')
    expect(JSON.stringify(agent)).not.toContain('a@b.co')
  })
})

describe('requestCode on a claimed server', () => {
  it('an address without an account gets the plain not-a-member answer and no code', async () => {
    sendVerificationOTPMock.mockClear()
    signInRefusalMock.mockResolvedValueOnce(
      "You're not a member of Kindred yet. Ask the owner for an invite.",
    )
    const out = (await requestCode(event({ email: 'Stranger@X.co' }), { requireTerms: false })) as {
      status: number
      data: { step: string; message: string }
    }
    expect(signInRefusalMock).toHaveBeenCalledWith('stranger@x.co')
    expect(out.status).toBe(403)
    expect(out.data).toEqual({
      step: 'email',
      email: 'stranger@x.co',
      message: "You're not a member of Kindred yet. Ask the owner for an invite.",
      agent: expect.objectContaining({
        attempted: expect.stringContaining('Sending a sign-in code'),
      }),
    })
    expect(sendVerificationOTPMock).not.toHaveBeenCalled()
  })
})

describe('requestCode when Better Auth swallows the sender error', () => {
  it('still reports the failure instead of showing the code step', async () => {
    sendVerificationOTPMock.mockImplementation(async ({ body }: { body: { email: string } }) => {
      recordDeliveryFailure(body.email, new Error('Owlery 502'))
      return { success: true } // what Better Auth returns after logging the background error
    })
    const out = (await requestCode(event({ email: 'a@b.co' }), { requireTerms: false })) as {
      status: number
      data: { step: string; message: string }
    }
    expect(out.status).toBe(503)
    expect(out.data).toMatchObject({ step: 'email', message: 'Owlery 502' })
  })
})

describe('verifyCode', () => {
  it('signs in (or up) with a valid code and redirects home', async () => {
    signInEmailOTPMock.mockResolvedValue({ token: 't' })
    await expect(verifyCode(event({ email: 'a@b.co', code: '123456' }))).rejects.toMatchObject({
      status: 302,
      location: '/',
    })
    expect(signInEmailOTPMock).toHaveBeenCalledWith({
      body: { email: 'a@b.co', otp: '123456' },
      headers: expect.any(Headers),
    })
  })

  it('rejects anything that is not six digits without calling Better Auth', async () => {
    signInEmailOTPMock.mockClear()
    const out = (await verifyCode(event({ email: 'a@b.co', code: '12ab' }))) as {
      status: number
      data: { message: string }
    }
    expect(out.data.message).toBe('Enter the 6-digit code from the email')
    // The typed code never reaches the agent half.
    expect(JSON.stringify((out.data as unknown as { agent: unknown }).agent)).not.toContain('12ab')
    expect(signInEmailOTPMock).not.toHaveBeenCalled()
  })

  it('stays on the code step with the reason when the code is wrong or signup is closed', async () => {
    signInEmailOTPMock.mockRejectedValue(
      new Error('This company already has an owner. Ask them to invite you.'),
    )
    const out = (await verifyCode(event({ email: 'x@y.co', code: '111111' }))) as {
      status: number
      data: { step: string; message: string }
    }
    expect(out.status).toBe(400)
    expect(out.data).toMatchObject({
      step: 'code',
      message: 'This company already has an owner. Ask them to invite you.',
    })
  })
})

describe('open join (members.open_join) on /signup', () => {
  it('a new address gets the same code: the members-only gate is not asked, nothing else changes', async () => {
    sendVerificationOTPMock.mockReset().mockResolvedValue({ success: true })
    signInRefusalMock.mockClear()
    const out = await requestCode(event({ email: 'Visitor@X.co', acceptTerms: 'on' }), { requireTerms: true, openJoin: true })
    expect(signInRefusalMock).not.toHaveBeenCalled()
    expect(sendVerificationOTPMock).toHaveBeenCalledWith({ body: { email: 'visitor@x.co', type: 'sign-in' } })
    expect(out).toMatchObject({ step: 'code', email: 'visitor@x.co' })
  })

  it('still requires the terms', async () => {
    sendVerificationOTPMock.mockClear()
    const out = (await requestCode(event({ email: 'v@x.co' }), { requireTerms: true, openJoin: true })) as { status: number }
    expect(out.status).toBe(400)
    expect(sendVerificationOTPMock).not.toHaveBeenCalled()
  })

  it('verifying asks for a name and signs in with it inside the open-join scope', async () => {
    const { openJoinScope } = await import('./owner-policy')
    let scope: unknown = null
    signInEmailOTPMock.mockReset().mockImplementation(async () => {
      scope = openJoinScope.getStore()
      return { token: 't' }
    })
    await expect(verifyCode(event({ email: 'v@x.co', code: '123456', name: ' Vera ' }), { openJoin: true })).rejects.toMatchObject({
      status: 302,
      location: '/',
    })
    expect(signInEmailOTPMock).toHaveBeenCalledWith({
      body: { email: 'v@x.co', otp: '123456', name: 'Vera' },
      headers: expect.any(Headers),
    })
    expect(scope).toEqual({ email: 'v@x.co' })
  })

  it('without a name nothing is verified', async () => {
    signInEmailOTPMock.mockClear()
    const out = (await verifyCode(event({ email: 'v@x.co', code: '123456', name: '  ' }), { openJoin: true })) as {
      status: number
      data: { step: string; message: string }
    }
    expect(out.status).toBe(400)
    expect(out.data).toMatchObject({ step: 'code', message: 'Enter your name.' })
    expect(signInEmailOTPMock).not.toHaveBeenCalled()
  })

  it('a normal sign-in runs outside the open-join scope', async () => {
    const { openJoinScope } = await import('./owner-policy')
    let scope: unknown = 'unset'
    signInEmailOTPMock.mockReset().mockImplementation(async () => {
      scope = openJoinScope.getStore()
      return { token: 't' }
    })
    await expect(verifyCode(event({ email: 'a@b.co', code: '123456' }))).rejects.toMatchObject({ status: 302 })
    expect(scope).toBeUndefined()
  })
})
