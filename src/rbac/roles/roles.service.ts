import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateRoleDto, ModulePermissionDto, UpdateRoleDto } from './dto/role.dto';

const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'] as const;

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string) {
    const roles = await this.prisma.role.findMany({
      where: {
        OR: [{ companyId }, { companyId: null }],
      },
      include: {
        users: { select: { firstName: true, lastName: true } },
        rolePermissions: { include: { permission: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    return roles.map((r) => this.mapRole(r));
  }

  async create(companyId: string, dto: CreateRoleDto) {
    const role = await this.prisma.role.create({
      data: {
        companyId,
        name: dto.name,
        description: dto.description,
        status: dto.status ?? 'Active',
        isActive: (dto.status ?? 'Active') === 'Active',
      },
    });

    if (dto.permissions?.length) {
      await this.syncRolePermissions(role.id, dto.permissions);
    }

    const fullRole = await this.prisma.role.findUniqueOrThrow({
      where: { id: role.id },
      include: {
        users: { select: { firstName: true, lastName: true } },
        rolePermissions: { include: { permission: true } },
      },
    });

    return this.mapRole(fullRole);
  }

  async update(companyId: string, id: string, dto: UpdateRoleDto) {
    const existing = await this.prisma.role.findFirst({
      where: { id, OR: [{ companyId }, { companyId: null }] },
    });
    if (!existing) {
      throw new NotFoundException('Role not found');
    }

    await this.prisma.role.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.status !== undefined
          ? { status: dto.status, isActive: dto.status === 'Active' }
          : {}),
      },
    });

    if (dto.permissions) {
      await this.syncRolePermissions(id, dto.permissions);
    }

    const updated = await this.prisma.role.findUniqueOrThrow({
      where: { id },
      include: {
        users: { select: { firstName: true, lastName: true } },
        rolePermissions: { include: { permission: true } },
      },
    });

    return this.mapRole(updated);
  }

  async remove(companyId: string, id: string) {
    const existing = await this.prisma.role.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Role not found or cannot delete system role');
    }
    await this.prisma.role.delete({ where: { id } });
    return { message: 'Role deleted successfully' };
  }

  private async syncRolePermissions(
    roleId: string,
    permissions: ModulePermissionDto[],
  ) {
    await this.prisma.rolePermission.deleteMany({ where: { roleId } });

    const permissionIds: string[] = [];
    for (const mod of permissions) {
      for (const action of ACTIONS) {
        if (mod[action]) {
          const permName = `${mod.moduleKey}:${action}`;
          const perm = await this.prisma.permission.upsert({
            where: { name: permName },
            update: {},
            create: {
              name: permName,
              module: mod.moduleKey,
              action,
              description: `${action} on ${mod.moduleName ?? mod.moduleKey}`,
            },
          });
          permissionIds.push(perm.id);
        }
      }
    }

    if (permissionIds.length > 0) {
      await this.prisma.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId, permissionId })),
        skipDuplicates: true,
      });
    }
  }

  private mapRole(role: {
    id: string;
    name: string;
    description: string | null;
    status: string;
    isSystem: boolean;
    isSuperAdmin: boolean;
    updatedAt: Date;
    users: Array<{ firstName: string; lastName: string }>;
    rolePermissions: Array<{ permission: { module: string; action: string } }>;
  }) {
    const moduleMap = new Map<
      string,
      Record<(typeof ACTIONS)[number], boolean>
    >();

    for (const rp of role.rolePermissions) {
      const mod = rp.permission.module;
      const act = rp.permission.action as (typeof ACTIONS)[number];
      if (!moduleMap.has(mod)) {
        moduleMap.set(mod, {
          view: false,
          create: false,
          edit: false,
          delete: false,
          approve: false,
          export: false,
        });
      }
      const entry = moduleMap.get(mod);
      if (entry && act in entry) {
        entry[act] = true;
      }
    }

    return {
      id: role.id,
      name: role.name,
      description: role.description ?? '',
      status: role.status as 'Active' | 'Inactive',
      isSystem: role.isSystem,
      isSuperAdmin: role.isSuperAdmin,
      assignedUsers: role.users.map((u) => `${u.firstName} ${u.lastName}`.trim()),
      permissions: Array.from(moduleMap.entries()).map(([moduleKey, acts]) => ({
        moduleKey,
        moduleName: moduleKey,
        sidebarKeys: [],
        ...acts,
      })),
      updatedAt: role.updatedAt.toISOString().split('T')[0],
    };
  }
}
