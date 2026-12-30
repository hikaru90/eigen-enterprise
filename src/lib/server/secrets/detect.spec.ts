import { describe, expect, it } from 'vitest'
import { findSecrets, replaceSecrets, secretValue } from './detect'

const values = (text: string) => findSecrets(text).map((f) => f.value)

describe('findSecrets', () => {
  it.each([
    ['password: hunter2!', ['hunter2!']],
    ['Passwort: Hund.Katze1 und dann weiter', ['Hund.Katze1']],
    ['**Passwort:** Abcdef12.', ['Abcdef12']],
    ['password: "my dog 77"', ['my dog 77']],
    ['Password: ab"cd12!x', ['ab"cd12!x']],
    ['Server=db;Password=abc123x;Database=y', ['abc123x']],
    ['https://x.example/?q=1&api_key=abcd1234&z=2', ['abcd1234']],
    ['postgres://u:p4ssword@host/db', ['p4ssword']],
    ['<p>password: abc123xyz</p>', ['abc123xyz']],
    ['aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', ['wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY']],
    [`key sk-${'a1'.repeat(12)} here`, [`sk-${'a1'.repeat(12)}`]],
  ])('finds the whole value in %j', (text, expected) => {
    expect(values(text)).toEqual(expected)
  })

  it('finds a value inside JSON, and inside JSON in JSON, without its quotes', () => {
    const json = JSON.stringify({ text: 'password: abc123xyz\nnext', apiKey: 'k3yk3yk3y' })
    expect(values(json)).toEqual(['abc123xyz', 'k3yk3yk3y'])
    expect(values(JSON.stringify(json))).toContain('k3yk3yk3y')
  })

  it.each([
    'The secret: always be kind',
    'password: "The password of the user"',
    'password: process.env.PASSWORD1',
    'password: z.string().min(1)',
    'password: form.password',
    'password: ••••••••',
    'max_tokens: 1234567',
    'secret://password-0123456789ab',
    'password: secret://password-0123456789ab',
  ])('leaves %j alone', (text) => {
    expect(values(text)).toEqual([])
  })

  it('a private key out of JSON is replaced whole and kept with its real line breaks', () => {
    const key = '-----BEGIN PRIVATE KEY-----\\nMIIabc\\n-----END PRIVATE KEY-----'
    const text = `{"k":"${key}"}`
    const found = findSecrets(text)
    expect(found.map((f) => f.kind)).toEqual(['private-key'])
    expect(secretValue(found[0]!)).toBe(key.replaceAll('\\n', '\n'))
    expect(replaceSecrets(text, found, () => 'REF')).toBe('{"k":"REF"}')
  })
})
