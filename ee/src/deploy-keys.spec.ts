import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { checkDeployKey, createDeployKey, deleteDeployKey, GITHUB_KNOWN_HOSTS, sshRepoUrl } from './deploy-keys.ts'
import { PATHS } from './paths.ts'
import { SecretStore } from './secret-store.ts'
import { checkSourceWrite, commitSource, fetchSource, SOURCE_PROBLEM, SourceWriteError } from './sources.ts'
import type { RunResult, System } from './system.ts'

const PRIVATE = '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAfakekeymaterial\n-----END OPENSSH PRIVATE KEY-----\n'
const PUBLIC = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFAKE ee-deploy'

type FileEntry = { content: string; mode?: number }
type Call = { cmd: string; args: string[]; env?: Record<string, string>; filesAtCall: Map<string, FileEntry> }

/** In-memory box: ssh-keygen writes a key pair, git answers ls-remote/fetch from a script. */
class FakeSystem implements System {
  files = new Map<string, FileEntry>()
  calls: Call[] = []
  lsRemote: RunResult = {
    code: 0,
    stdout: `${'a'.repeat(40)}\trefs/heads/main\n${'b'.repeat(40)}\trefs/heads/feature/x\n`,
    stderr: '',
  }

  /** What the remote answers a push (or a dry-run push). */
  push: RunResult = { code: 0, stdout: `To x\n \t${'d'.repeat(40)}:refs/heads/main\t${'c'.repeat(7)}..${'d'.repeat(7)}\nDone\n`, stderr: '' }

  async readFile(p: string) {
    return this.files.get(p)?.content ?? null
  }
  async writeFile(p: string, c: string, mode?: number) {
    this.files.set(p, { content: c, mode })
  }
  async mkdirp() {}
  async exists(p: string) {
    return [...this.files.keys()].some((k) => k === p || k.startsWith(p + '/'))
  }
  async remove(p: string) {
    for (const k of [...this.files.keys()]) if (k === p || k.startsWith(p + '/')) this.files.delete(k)
  }
  async sha256File(): Promise<string> {
    throw new Error('unused')
  }
  async run(cmd: string, args: string[], opts?: { env?: Record<string, string> }): Promise<RunResult> {
    this.calls.push({ cmd, args, env: opts?.env, filesAtCall: new Map(this.files) })
    if (cmd === 'ssh-keygen') {
      const f = args[args.indexOf('-f') + 1]!
      this.files.set(f, { content: PRIVATE, mode: 0o600 })
      this.files.set(`${f}.pub`, { content: `${PUBLIC}\n`, mode: 0o644 })
      return { code: 0, stdout: '', stderr: '' }
    }
    if (cmd === 'git' && args.includes('ls-remote')) return this.lsRemote
    if (cmd === 'git' && args.includes('push')) return this.push
    if (cmd === 'git' && args.includes('rev-parse')) return { code: 0, stdout: `${'c'.repeat(40)}\n`, stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  async httpOk() {
    return true
  }
  async caddyLoad() {}
  async sleep() {}
  now() {
    return new Date('2026-10-20T00:00:00Z')
  }
}

async function box() {
  const sys = new FakeSystem()
  sys.files.set(PATHS.masterKey, { content: randomBytes(32).toString('base64') })
  const store = await SecretStore.open(sys)
  return { sys, store }
}

describe('deploy keys', () => {
  it('generates an ed25519 key pair with ssh-keygen and returns only the public key', async () => {
    const { sys, store } = await box()
    const out = await createDeployKey(sys, store, { repo: 'kindred/app' })
    expect(out).toEqual({ keyId: expect.stringMatching(/^dk_[a-f0-9]{24}$/), publicKey: PUBLIC })
    const gen = sys.calls.find((c) => c.cmd === 'ssh-keygen')!
    expect(gen.args).toEqual(expect.arrayContaining(['-t', 'ed25519', '-N', '', '-q']))
    // The temp key files are gone afterwards.
    expect([...sys.files.keys()].filter((k) => k.startsWith(PATHS.sshTmp))).toEqual([])
  })

  it('stores the private key sealed: the store file never holds it in plaintext', async () => {
    const { sys, store } = await box()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    const blob = sys.files.get(PATHS.secrets)!
    expect(blob.mode).toBe(0o600)
    expect(blob.content).not.toContain('fakekeymaterial')
    expect(blob.content.startsWith('ee-secrets-v1.')).toBe(true)
    const reopened = await SecretStore.open(sys)
    const saved = JSON.parse(reopened.all()['_deploy_keys']![keyId]!)
    expect(saved).toEqual({ repo: 'kindred/app', publicKey: PUBLIC, privateKey: PRIVATE })
  })

  it('rejects a repo that is not owner/repo', async () => {
    const { sys, store } = await box()
    await expect(createDeployKey(sys, store, { repo: 'kindred/app;rm -rf /' })).rejects.toThrow(/owner\/repo/)
  })

  it('check runs a read-only git ls-remote over ssh with the key file and pinned GitHub host keys', async () => {
    const { sys, store } = await box()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    const out = await checkDeployKey(sys, store, keyId, { repo: 'kindred/app' })
    expect(out).toEqual({ ok: true, branches: ['feature/x', 'main'] })

    const call = sys.calls.find((c) => c.cmd === 'git' && c.args.includes('ls-remote'))!
    expect(call.args).toEqual(['ls-remote', '--heads', 'git@github.com:kindred/app.git'])
    const ssh = call.env!.GIT_SSH_COMMAND!
    expect(ssh).toContain('-o StrictHostKeyChecking=yes')
    expect(ssh).toContain('-o IdentitiesOnly=yes')
    expect(ssh).toContain('-o BatchMode=yes')
    expect(ssh).not.toContain('accept-new')
    expect(ssh).not.toContain('StrictHostKeyChecking=no')
    const keyPath = /-i (\S+)/.exec(ssh)![1]!
    const khPath = /UserKnownHostsFile=(\S+)/.exec(ssh)![1]!
    // At the moment ssh ran, the key file existed with mode 0600 and known_hosts held GitHub's keys.
    expect(call.filesAtCall.get(keyPath)).toEqual({ content: PRIVATE, mode: 0o600 })
    expect(call.filesAtCall.get(khPath)!.content).toBe(GITHUB_KNOWN_HOSTS)
    expect(GITHUB_KNOWN_HOSTS).toContain(
      'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
    )
    // …and both are deleted after use.
    expect(sys.files.has(keyPath)).toBe(false)
    expect(sys.files.has(khPath)).toBe(false)
  })

  it('check reports a refusal as a code, keeping the ssh output only as detail for the log', async () => {
    const { sys, store } = await box()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    sys.lsRemote = {
      code: 128,
      stdout: '',
      stderr: 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
    }
    const out = await checkDeployKey(sys, store, keyId, { repo: 'kindred/app' })
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.error).toBe('not_accepted')
    expect(out.detail).toContain('Permission denied')
    expect([...sys.files.keys()].filter((k) => k.startsWith(PATHS.sshTmp))).toEqual([])
  })

  it('check refuses a key that belongs to another repo', async () => {
    const { sys, store } = await box()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    await expect(checkDeployKey(sys, store, keyId, { repo: 'kindred/other' })).rejects.toThrow(/belongs to kindred\/app/)
  })

  it('delete removes the key from the sealed store; deleting an unknown key fails loud', async () => {
    const { sys, store } = await box()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    await deleteDeployKey(store, keyId)
    expect((await SecretStore.open(sys)).all()['_deploy_keys']?.[keyId]).toBeUndefined()
    await expect(deleteDeployKey(store, keyId)).rejects.toThrow(/no deploy key/)
  })

  it('fetchSource with a deploy key fetches over ssh with the key and pinned hosts, then cleans up', async () => {
    const { sys, store } = await box()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    const rev = await fetchSource(sys, { name: 'app', url: sshRepoUrl('kindred/app'), ref: 'main', deployKeyId: keyId }, store)
    expect(rev).toBe('c'.repeat(40))
    const call = sys.calls.find((c) => c.cmd === 'git' && c.args.includes('fetch'))!
    expect(call.args).toContain('git@github.com:kindred/app.git')
    expect(call.env!.GIT_SSH_COMMAND).toContain('StrictHostKeyChecking=yes')
    const keyPath = /-i (\S+)/.exec(call.env!.GIT_SSH_COMMAND!)![1]!
    expect(call.filesAtCall.get(keyPath)?.mode).toBe(0o600)
    expect(sys.files.has(keyPath)).toBe(false)
  })

  it('fetchSource refuses a deploy key for a different repo than the url', async () => {
    const { sys, store } = await box()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    await expect(
      fetchSource(sys, { name: 'x', url: sshRepoUrl('kindred/other'), ref: 'main', deployKeyId: keyId }, store),
    ).rejects.toThrow(/belongs to kindred\/app/)
  })
})

describe('pushing a commit (commitSource / checkSourceWrite) with the credential a fetch uses', () => {
  const READ_ONLY = {
    code: 128,
    stdout: '',
    stderr: 'ERROR: The key you are authenticating with has been marked as read only.\nfatal: Could not read from remote repository.\n',
  }
  const commitWith = (auth: { url: string; deployKeyId?: string; token?: string }) => ({
    name: 'gh-app',
    ref: 'main',
    ...auth,
    base: 'c'.repeat(40),
    files: [{ path: 'notes.txt', content: 'hello' }],
    message: 'm',
    author: { name: 'eigenEnterprise', email: 'ee@os.example.com' },
  })
  async function withMirror() {
    const b = await box()
    b.sys.files.set(`${PATHS.company}/sources/gh-app.git`, { content: '' })
    return b
  }

  it('pushes over ssh with the deploy key (0600 for that one call, then gone) and moves the mirror only after the push', async () => {
    const { sys, store } = await withMirror()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    await commitSource(sys, commitWith({ url: sshRepoUrl('kindred/app'), deployKeyId: keyId }), store)
    const push = sys.calls.find((c) => c.cmd === 'git' && c.args.includes('push'))!
    expect(push.args).toContain('git@github.com:kindred/app.git')
    expect(push.args).not.toContain('--force')
    expect(push.args.at(-1)).toMatch(/:refs\/heads\/main$/)
    expect(push.args.at(-1)!.startsWith('+')).toBe(false)
    const keyPath = /-i (\S+)/.exec(push.env!.GIT_SSH_COMMAND!)![1]!
    expect(push.filesAtCall.get(keyPath)?.mode).toBe(0o600)
    expect(sys.files.has(keyPath)).toBe(false)
    const order = sys.calls.map((c) => (c.args.includes('push') ? 'push' : c.args.includes('update-ref') ? 'update-ref' : null)).filter(Boolean)
    expect(order).toEqual(['push', 'update-ref'])
  })

  it('a read-only deploy key is push_denied (403), and the mirror is not moved', async () => {
    const { sys, store } = await withMirror()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    sys.push = READ_ONLY
    const err = await commitSource(sys, commitWith({ url: sshRepoUrl('kindred/app'), deployKeyId: keyId }), store).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SourceWriteError)
    expect(err).toMatchObject({ status: 403, type: SOURCE_PROBLEM.pushDenied })
    expect(sys.calls.some((c) => c.args.includes('update-ref'))).toBe(false)
    expect([...sys.files.keys()].filter((k) => k.startsWith(PATHS.sshTmp) || k.startsWith(PATHS.sourcesTmp))).toEqual([])
  })

  it('an App token without contents:write is push_denied, and the token never shows in the message', async () => {
    const { sys, store } = await withMirror()
    const token = 'ghs_SECRETTOKEN123'
    const header = Buffer.from(`x-access-token:${token}`).toString('base64')
    sys.push = {
      code: 128,
      stdout: '',
      stderr: `remote: Write access to repository not granted.\nfatal: unable to access 'https://github.com/kindred/app.git/': The requested URL returned error: 403 (Authorization: Basic ${header})\n`,
    }
    const err = (await commitSource(sys, commitWith({ url: 'https://github.com/kindred/app.git', token }), store).catch((e: unknown) => e)) as Error
    expect(err).toMatchObject({ status: 403, type: SOURCE_PROBLEM.pushDenied })
    expect(err.message).not.toContain(header)
    expect(err.message).not.toContain(token)
    const push = sys.calls.find((c) => c.cmd === 'git' && c.args.includes('push'))!
    expect(push.args).toContain(`http.extraHeader=Authorization: Basic ${header}`)
    expect(push.env).toEqual({ GIT_TERMINAL_PROMPT: '0' })
  })

  it("the remote's own rule (a protected branch) is push_refused; a moved branch is push_rejected; anything else push_failed", async () => {
    const { sys, store } = await withMirror()
    const https = commitWith({ url: 'https://github.com/kindred/app.git' })
    sys.push = { code: 1, stdout: `To x\n!\t${'d'.repeat(40)}:refs/heads/main\t[remote rejected] (protected branch hook declined)\nDone\n`, stderr: '' }
    await expect(commitSource(sys, https, store)).rejects.toMatchObject({ status: 403, type: SOURCE_PROBLEM.pushRefused })
    sys.push = { code: 1, stdout: `To x\n!\t${'d'.repeat(40)}:refs/heads/main\t[rejected] (fetch first)\nDone\n`, stderr: '' }
    await expect(commitSource(sys, https, store)).rejects.toMatchObject({ status: 409, type: SOURCE_PROBLEM.pushRejected })
    sys.push = { code: 128, stdout: '', stderr: "fatal: unable to access 'https://github.com/kindred/app.git/': Could not resolve host: github.com\n" }
    await expect(commitSource(sys, https, store)).rejects.toMatchObject({ status: 502, type: SOURCE_PROBLEM.pushFailed })
  })

  it('the write check is a dry-run push of the head: ok, or denied with git\'s message', async () => {
    const { sys, store } = await withMirror()
    const { keyId } = await createDeployKey(sys, store, { repo: 'kindred/app' })
    const check = { name: 'gh-app', ref: 'main', url: sshRepoUrl('kindred/app'), deployKeyId: keyId }
    expect(await checkSourceWrite(sys, check, store)).toEqual({ ok: true, message: null, denied: false })
    const dry = sys.calls.find((c) => c.cmd === 'git' && c.args.includes('push'))!
    expect(dry.args).toContain('--dry-run')
    expect(dry.args.at(-1)).toBe(`${'c'.repeat(40)}:refs/heads/main`)
    sys.push = READ_ONLY
    const denied = await checkSourceWrite(sys, check, store)
    expect(denied).toMatchObject({ ok: false, denied: true })
    expect(denied.message).toContain('marked as read only')
  })
})
