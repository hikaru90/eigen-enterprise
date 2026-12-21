import { beforeEach, describe, expect, it, vi } from 'vitest'

const { resolveProjectAccessMock, getUserRoleMock, withDbUserMock } = vi.hoisted(() => ({
  resolveProjectAccessMock: vi.fn(),
  getUserRoleMock: vi.fn(),
  withDbUserMock: vi.fn(async (_userId: string, fn: () => Promise<unknown>) => fn()),
}))

vi.mock('$lib/server/memory/memory-visibility', () => ({ resolveProjectAccess: resolveProjectAccessMock }))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: getUserRoleMock }))
vi.mock('$lib/server/db', () => ({ withDbUser: withDbUserMock }))

import { asProjectOwner, canTidyProject, ProjectTidyRefused } from './project-tidy-access'

const access = (ownerId: string, visibility: 'company' | 'private') => ({
  entityId: 'p1',
  ownerId,
  ownerName: 'Ony',
  visibility,
  systemKey: null,
  editable: false,
})

describe('canTidyProject', () => {
  it('lets the owner tidy their own project, private or shared', () => {
    expect(canTidyProject({ actorId: 'u1', actorRole: 'member', ownerId: 'u1', visibility: 'private' })).toBe(true)
  })
  it('lets owner and admins tidy a colleague’s shared project', () => {
    expect(canTidyProject({ actorId: 'u1', actorRole: 'owner', ownerId: 'u2', visibility: 'company' })).toBe(true)
    expect(canTidyProject({ actorId: 'u1', actorRole: 'admin', ownerId: 'u2', visibility: 'company' })).toBe(true)
  })
  it('keeps a member off a colleague’s project, and everyone off a colleague’s private one', () => {
    expect(canTidyProject({ actorId: 'u1', actorRole: 'member', ownerId: 'u2', visibility: 'company' })).toBe(false)
    expect(canTidyProject({ actorId: 'u1', actorRole: 'owner', ownerId: 'u2', visibility: 'private' })).toBe(false)
  })
})

describe('asProjectOwner', () => {
  beforeEach(() => vi.clearAllMocks())

  it('runs as the actor on their own project, without a second session', async () => {
    resolveProjectAccessMock.mockResolvedValue(access('u1', 'private'))
    await expect(asProjectOwner('u1', 'p1', async (owner) => owner)).resolves.toBe('u1')
    expect(withDbUserMock).not.toHaveBeenCalled()
  })

  it('runs an admin’s tidy-up as the colleague, in the colleague’s session', async () => {
    resolveProjectAccessMock.mockResolvedValue(access('u2', 'company'))
    getUserRoleMock.mockResolvedValue('admin')
    await expect(asProjectOwner('u1', 'p1', async (owner) => owner)).resolves.toBe('u2')
    expect(withDbUserMock).toHaveBeenCalledWith('u2', expect.any(Function))
  })

  it('refuses a member on a colleague’s shared project', async () => {
    resolveProjectAccessMock.mockResolvedValue(access('u2', 'company'))
    getUserRoleMock.mockResolvedValue('member')
    await expect(asProjectOwner('u1', 'p1', async () => 'x')).rejects.toBeInstanceOf(ProjectTidyRefused)
  })

  it('a colleague’s private project, or none, is not found', async () => {
    resolveProjectAccessMock.mockResolvedValue(access('u2', 'private'))
    getUserRoleMock.mockResolvedValue('owner')
    await expect(asProjectOwner('u1', 'p1', async () => 'x')).rejects.toThrow(/not found/i)
    resolveProjectAccessMock.mockResolvedValue(null)
    await expect(asProjectOwner('u1', 'p1', async () => 'x')).rejects.toThrow(/not found/i)
  })
})
