import { ForbiddenException } from '@nestjs/common';
import { RolesService } from './roles.service';

describe('RolesService privilege escalation guards', () => {
  const companyId = 'comp-1';
  const pmActor = {
    id: 'user-pm',
    email: 'anu12@gmail.com',
    companyId,
    roleId: 'role-pm',
    roleName: 'PROJECT_MANAGER',
  } as any;

  let service: RolesService;
  let prismaMock: any;
  let auditMock: any;

  beforeEach(() => {
    prismaMock = {
      role: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      rolePermission: {
        findMany: jest.fn(),
      },
    };
    auditMock = { log: jest.fn() };
    service = new RolesService(prismaMock, auditMock);
  });

  it('blocks creating a SUPER_ADMIN role', async () => {
    await expect(
      service.create(companyId, { name: 'SUPER_ADMIN', permissions: [] }, pmActor),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks editing the SUPER_ADMIN role', async () => {
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-sa',
      companyId,
      name: 'SUPER_ADMIN',
      isSuperAdmin: true,
      isSystem: true,
    });

    await expect(
      service.update(companyId, 'role-sa', { description: 'hack' }, pmActor),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks deleting the SUPER_ADMIN role', async () => {
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-sa',
      companyId,
      name: 'SUPER_ADMIN',
      isSuperAdmin: true,
      isSystem: true,
    });

    await expect(service.remove(companyId, 'role-sa', pmActor)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks a non-SUPER_ADMIN from modifying their own role permissions', async () => {
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-pm',
      companyId,
      name: 'PROJECT_MANAGER',
      isSuperAdmin: false,
      isSystem: true,
    });

    await expect(
      service.update(
        companyId,
        'role-pm',
        { permissions: [{ moduleKey: 'settings', view: true, create: true, edit: true, delete: true }] },
        pmActor,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks a non-SUPER_ADMIN from granting permissions they do not have', async () => {
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-other',
      companyId,
      name: 'CUSTOM_ROLE',
      isSuperAdmin: false,
      isSystem: false,
    });
    prismaMock.rolePermission.findMany.mockResolvedValue([
      { permission: { module: 'settings', action: 'view' } },
    ]);

    await expect(
      service.update(
        companyId,
        'role-other',
        { permissions: [{ moduleKey: 'settings', view: true, create: true, edit: false, delete: false }] },
        pmActor,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks editing a role that has permissions the actor does not hold', async () => {
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-higher',
      companyId,
      name: 'FINANCE',
      isSuperAdmin: false,
      isSystem: false,
    });
    prismaMock.rolePermission.findMany
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([{ permission: { module: 'finance', action: 'edit' } }]);

    await expect(
      service.update(companyId, 'role-higher', { description: 'edited' }, pmActor),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks deleting a role that has permissions the actor does not hold', async () => {
    prismaMock.role.findFirst.mockResolvedValue({
      id: 'role-higher',
      companyId,
      name: 'FINANCE',
      isSuperAdmin: false,
      isSystem: false,
      _count: { users: 0 },
    });
    prismaMock.rolePermission.findMany
      .mockResolvedValueOnce([{ permission: { module: 'settings', action: 'view' } }])
      .mockResolvedValueOnce([{ permission: { module: 'finance', action: 'delete' } }]);

    await expect(service.remove(companyId, 'role-higher', pmActor)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
