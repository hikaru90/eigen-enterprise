import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { MailNotConfiguredError, MailSetupError } from '../company-mail'
import { AudienceError } from '../../../../../modules/email/platform/flows/service'
import { TemplateError, TemplateRenderError } from '../../../../../modules/email/platform/templates/service'
import { parseInput, requireV1Key, V1Error, v1ErrorOf, v1Run } from './http'

const user = { id: 'u1', email: '', name: '', emailVerified: false, createdAt: new Date(), updatedAt: new Date(), image: null }
const deps = (scopes: { mailSend: boolean; mailManage: boolean } | null, admin: boolean) => ({
  scopes: async () => scopes,
  isAdmin: async () => admin,
})
const send = { mailSend: true, mailManage: false }
const full = { mailSend: true, mailManage: true }
const withKey = { user, apiKeyAuth: { id: 'k', name: 'app' } }

describe('v1 API: who may call (eigenEnterprise API keys, Owlery FULL vs SENDING)', () => {
  it('401 without a key (a session cookie never sets apiKeyAuth) or with a revoked one', async () => {
    await expect(requireV1Key(deps(full, true), { user }, { manage: false })).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' })
    await expect(requireV1Key(deps(null, true), withKey, { manage: false })).rejects.toMatchObject({ status: 401 })
  })

  it('mail needs "Can send mail"', async () => {
    await expect(requireV1Key(deps({ mailSend: false, mailManage: true }, true), withKey, { manage: false })).rejects.toMatchObject({ status: 403 })
    await expect(requireV1Key(deps(send, false), withKey, { manage: false })).resolves.toEqual({ id: 'k', name: 'app', userId: 'u1', isAdmin: false, mailDomain: null })
  })

  it('contact books, contacts and domains need "Can manage mail" on a key of the owner or an admin; an app sending key never reaches them', async () => {
    await expect(requireV1Key(deps(send, true), withKey, { manage: true })).rejects.toMatchObject({ status: 403 })
    await expect(requireV1Key(deps(full, false), withKey, { manage: true })).rejects.toMatchObject({ status: 403 })
    await expect(requireV1Key(deps(full, true), withKey, { manage: true })).resolves.toMatchObject({ isAdmin: true })
  })
})

describe('v1 API: errors in Owlery’s shape, by error class (never by wording)', () => {
  it('maps each service error class to its status', () => {
    expect(v1ErrorOf(new AudienceError('That list does not exist (any more).'))).toMatchObject({ status: 400, code: 'BAD_REQUEST' })
    expect(v1ErrorOf(new TemplateError('That template does not exist (any more).'))).toMatchObject({ status: 404, code: 'TEMPLATE_NOT_FOUND' })
    expect(v1ErrorOf(new TemplateRenderError('Missing variables: firstName.', ['firstName']))).toMatchObject({
      status: 422,
      details: { missing: ['firstName'] },
    })
    expect(v1ErrorOf(new MailNotConfiguredError())).toMatchObject({ status: 503 })
    expect(v1ErrorOf(new MailSetupError('Amazon said no'))).toMatchObject({ status: 502, code: 'DELIVERY_FAILED' })
    expect(v1ErrorOf(new Error('anything else'))).toBeNull()
  })

  it('answers { error: { message, code, details } } and rethrows real errors', async () => {
    const res = await v1Run(async () => {
      throw new V1Error(404, 'Email not found', 'NOT_FOUND')
    })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: { message: 'Email not found', code: 'NOT_FOUND' } })
    await expect(
      v1Run(async () => {
        throw new Error('db down')
      }),
    ).rejects.toThrow('db down')
  })

  it('validation names the fields', () => {
    try {
      parseInput(z.object({ to: z.string() }).strict(), { to: 1, extra: true })
      expect.unreachable()
    } catch (e) {
      expect(e).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', details: { fields: { to: expect.any(String), extra: 'unknown field' } } })
    }
  })
})
