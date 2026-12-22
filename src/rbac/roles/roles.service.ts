import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogsService } from '../../audit-logs/audit-logs.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateRoleDto, ModulePermissionDto, UpdateRoleDto } from './dto/role.dto';

const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'] as const;

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  private normalizeRoleName(name: string): string {
    return name.trim().toUpperCase().replace(/\s+/g, '_');
  }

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

  async create(companyId: string, dto: CreateRoleDto, actor?: AuthenticatedUser, ipAddress?: string | null) {
    const trimmedName = dto.name.trim();
    if (this.normalizeRoleName(trimmedName) === 'SUPER_ADMIN') {
      throw new ForbiddenException('Cannot create a SUPER_ADMIN role');
    }

    const duplicate = await this.prisma.role.findFirst({
      where: {
        OR: [{ companyId }, { companyId: null }],
        name: { equals: trimmedName, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('A role with this name already exists');
    }

    const status = dto.status ?? 'Active';
    const role = await this.prisma.role.create({
      data: {
        companyId,
        name: trimmedName,
        description: dto.description?.trim() || null,
        status,
        isActive: status === 'Active',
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

    const mapped = this.mapRole(fullRole);
    await this.auditLogsService.log({
      companyId,
      userId: actor?.id ?? null,
      actorName: actor?.email ?? 'System',
      action: 'ROLE_CREATED',
      module: 'Roles & Permissions',
      recordId: mapped.id,
      details: `Created role "${mapped.name}" (${mapped.status})`,
      ipAddress,
    });
    return mapped;
  }

  async update(companyId: string, id: string, dto: UpdateRoleDto, actor?: AuthenticatedUser, ipAddress?: string | null) {
    const existing = await this.prisma.role.findFirst({
      where: { id, OR: [{ companyId }, { companyId: null }] },
    });
    if (!existing) {
      throw new NotFoundException('Role not found');
    }
    if (existing.companyId === null) {
      throw new ForbiddenException('Global roles cannot be modified');
    }
    if (existing.isSuperAdmin || this.normalizeRoleName(existing.name) === 'SUPER_ADMIN') {
      throw new ForbiddenException('SUPER_ADMIN role is system-protected and cannot be modified');
    }
    if (existing.isSystem && dto.name !== undefined && dto.name.trim() !== existing.name) {
      throw new BadRequestException('System roles cannot be renamed');
    }
    if (dto.name !== undefined && dto.name.trim() !== existing.name) {
      const trimmedName = dto.name.trim();
      if (this.normalizeRoleName(trimmedName) === 'SUPER_ADMIN') {
        throw new ForbiddenException('Cannot rename a role to SUPER_ADMIN');
      }
      const duplicate = await this.prisma.role.findFirst({
        where: {
          id: { not: id },
          OR: [{ companyId }, { companyId: null }],
          name: { equals: trimmedName, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException('A role with this name already exists');
      }
    }

    const nextStatus = dto.status ?? existing.status;
    await this.prisma.role.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
        ...(dto.status !== undefined
          ? { status: nextStatus, isActive: nextStatus === 'Active' }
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

    const mapped = this.mapRole(updated);
    await this.auditLogsService.log({
      companyId,
      userId: actor?.id ?? null,
      actorName: actor?.email ?? 'System',
      action: 'ROLE_UPDATED',
      module: 'Roles & Permissions',
      recordId: mapped.id,
      details: `Updated role "${mapped.name}" (${mapped.status})`,
      ipAddress,
    });
    return mapped;
  }

  async remove(companyId: string, id: string, actor?: AuthenticatedUser, ipAddress?: string | null) {
    const existing = await this.prisma.role.findFirst({
      where: { id, OR: [{ companyId }, { companyId: null }] },
      include: { _count: { select: { users: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Role not found');
    }
    if (existing.companyId === null) {
      throw new ForbiddenException('Global roles cannot be deleted');
    }
    if (existing.isSuperAdmin || this.normalizeRoleName(existing.name) === 'SUPER_ADMIN') {
      throw new ForbiddenException('SUPER_ADMIN role cannot be deleted');
    }
    if (existing.isSystem) {
      throw new BadRequestException('System roles cannot be deleted');
    }
    if (existing._count.users > 0) {
      throw new BadRequestException(
        `Cannot delete role "${existing.name}" because it is assigned to ${existing._count.users} user(s)`,
      );
    }

    await this.prisma.role.delete({ where: { id } });
    await this.auditLogsService.log({
      companyId,
      userId: actor?.id ?? null,
      actorName: actor?.email ?? 'System',
      action: 'ROLE_DELETED',
      module: 'Roles & Permissions',
      recordId: id,
      details: `Deleted role "${existing.name}"`,
      ipAddress,
    });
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
