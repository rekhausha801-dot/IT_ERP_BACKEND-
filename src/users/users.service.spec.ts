import { ForbiddenException } from '@nestjs/common';
import { UsersService } from './users.service';

describe('UsersService privilege escalation guards', () => {
  const companyId = 'comp-1';
  const pmActor = {
    id: 'user-pm',
    email: 'anu12@gmail.com',
    companyId,
    roleId: 'role-pm',
    roleName: 'PROJECT_MANAGER',
  } as any;

  let service: UsersService;
  let prismaMock: any;
  let auditMock: any;

  beforeEach(() => {
    prismaMock = {
      user: {
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      role: {
        findFirst: jest.fn(),
      },
      rolePermission: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    auditMock = { log: jest.fn() };
    service = new UsersService(prismaMock, auditMock, {} as any, {} as any);
  });

  it('blocks non-SUPER_ADMIN from editing a SUPER_ADMIN user', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'user-sa',
      companyId,
      role: { id: 'role-sa', name: 'SUPER_ADMIN', isSuperAdmin: true },
    });

    await expect(
      service.update(companyId, pmActor, 'user-sa', { name: 'Hacked' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks non-SUPER_ADMIN from assigning the SUPER_ADMIN role', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'user-other',
      companyId,
      role: { id: 'role-emp', name: 'EMPLOYEE', isSuperAdmin: false },
    });
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-sa',
      name: 'SUPER_ADMIN',
      isSuperAdmin: true,
      isActive: true,
      status: 'Active',
    });

    await expect(
      service.assignRole(companyId, pmActor, 'user-other', 'role-sa'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks non-SUPER_ADMIN from changing their own role', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'user-pm',
      companyId,
      role: { id: 'role-pm', name: 'PROJECT_MANAGER', isSuperAdmin: false },
    });

    await expect(
      service.assignRole(companyId, pmActor, 'user-pm', 'role-other'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks creating a user with a role that has permissions the actor does not hold', async () => {
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-higher',
      name: 'FINANCE',
      isSuperAdmin: false,
      isActive: true,
      status: 'Active',
    });
    prismaMock.rolePermission.findMany
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([{ permission: { module: 'finance', action: 'edit' } }]);

    await expect(
      service.create(companyId, pmActor, {
        name: 'New User',
        email: 'new@example.com',
        password: 'Password@123',
        roleId: 'role-higher',
      } as any),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks assigning a role that has permissions the actor does not hold', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'user-other',
      companyId,
      roleId: 'role-emp',
      role: { id: 'role-emp', name: 'EMPLOYEE', isSuperAdmin: false },
    });
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-higher',
      name: 'FINANCE',
      isSuperAdmin: false,
      isActive: true,
      status: 'Active',
    });
    prismaMock.rolePermission.findMany
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([{ permission: { module: 'finance', action: 'edit' } }]);

    await expect(
      service.assignRole(companyId, pmActor, 'user-other', 'role-higher'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks editing a user whose role has permissions the actor does not hold', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'user-higher',
      companyId,
      roleId: 'role-higher',
      role: { id: 'role-higher', name: 'FINANCE', isSuperAdmin: false },
    });
    prismaMock.rolePermission.findMany
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([{ permission: { module: 'finance', action: 'edit' } }]);

    await expect(
      service.update(companyId, pmActor, 'user-higher', { name: 'Edited' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks changing status of a user whose role has permissions the actor does not hold', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'user-higher',
      companyId,
      roleId: 'role-higher',
      role: { id: 'role-higher', name: 'FINANCE', isSuperAdmin: false },
    });
    prismaMock.rolePermission.findMany
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([{ permission: { module: 'finance', action: 'edit' } }]);

    await expect(
      service.updateStatus(companyId, pmActor, 'user-higher', 'Suspended'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks resetting password of a user whose role has permissions the actor does not hold', async () => {
    prismaMock.user.findFirst.mockResolvedValue({
      id: 'user-higher',
      companyId,
      roleId: 'role-higher',
      email: 'fin@example.com',
      role: { id: 'role-higher', name: 'FINANCE', isSuperAdmin: false },
    });
    prismaMock.rolePermission.findMany
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([{ permission: { module: 'finance', action: 'edit' } }]);

    await expect(
      service.resetPassword(companyId, pmActor, 'user-higher'),
    ).rejects.toThrow(ForbiddenException);
  });
});
