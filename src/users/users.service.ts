import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateUserDto,
  UpdateUserDto,
} from './dto/user.dto';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogsService: AuditLogsService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {}

  private normalizeRole(name: string): string {
    return name.trim().toUpperCase().replace(/\s+/g, '_');
  }

  private isSuperAdminRole(role?: { name?: string | null; isSuperAdmin?: boolean | null } | null): boolean {
    if (!role) return false;
    return Boolean(role.isSuperAdmin) || this.normalizeRole(role.name || '') === 'SUPER_ADMIN';
  }

  private splitName(fullName: string): { firstName: string; lastName: string } {
    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) {
      throw new BadRequestException('Name is required');
    }
    const firstName = parts[0];
    const lastName = parts.slice(1).join(' ');
    return { firstName, lastName };
  }

  private mapUser(user: {
    id: string;
    loginId: string | null;
    email: string;
    firstName: string;
    lastName: string;
    isActive: boolean;
    roleId: string;
    branchId: string | null;
    createdAt: Date;
    updatedAt: Date;
    role: { id: string; name: string; isSuperAdmin: boolean };
    branch: { id: string; name: string } | null;
    employee: { branch: { id: string; name: string } | null } | null;
  }) {
    const resolvedBranch = user.branch ?? user.employee?.branch ?? null;
    const fullName = `${user.firstName} ${user.lastName}`.trim();
    return {
      id: user.id,
      loginId: user.loginId,
      name: fullName,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      roleId: user.roleId,
      role: user.role.name,
      isSuperAdmin: this.isSuperAdminRole(user.role),
      branchId: resolvedBranch?.id ?? user.branchId ?? null,
      branch: resolvedBranch?.name ?? '—',
      status: user.isActive ? 'Active' : 'Suspended',
      isActive: user.isActive,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  private readonly userInclude = {
    role: { select: { id: true, name: true, isSuperAdmin: true } },
    branch: { select: { id: true, name: true } },
    employee: {
      select: {
        branch: { select: { id: true, name: true } },
      },
    },
  };

  private async validateRoleAndBranch(
    companyId: string,
    actor: AuthenticatedUser,
    roleId?: string,
    branchId?: string | null,
  ) {
    let targetRole: { id: string; name: string; isSuperAdmin: boolean; isActive: boolean; status: string } | null = null;
    if (roleId !== undefined) {
      targetRole = await this.prisma.role.findFirst({
        where: { id: roleId, companyId },
        select: { id: true, name: true, isSuperAdmin: true, isActive: true, status: true },
      });
      if (!targetRole) {
        throw new BadRequestException('Selected role does not belong to your company');
      }
      if (!targetRole.isActive || targetRole.status !== 'Active') {
        throw new BadRequestException('Selected role is inactive');
      }
      if (this.isSuperAdminRole(targetRole) && this.normalizeRole(actor.roleName) !== 'SUPER_ADMIN') {
        throw new ForbiddenException('Only SUPER_ADMIN can assign the SUPER_ADMIN role');
      }
    }

    if (branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: branchId, companyId },
        select: { id: true },
      });
      if (!branch) {
        throw new BadRequestException('Selected branch does not belong to your company');
      }
    }

    return targetRole;
  }

  private async ensureNotLastSuperAdmin(companyId: string, userId: string) {
    const otherActiveSuperAdmins = await this.prisma.user.count({
      where: {
        companyId,
        id: { not: userId },
        isActive: true,
        role: {
          isActive: true,
          status: 'Active',
          OR: [{ isSuperAdmin: true }, { name: 'SUPER_ADMIN' }],
        },
      },
    });
    if (otherActiveSuperAdmins === 0) {
      throw new BadRequestException('Cannot deactivate or demote the last active SUPER_ADMIN');
    }
  }

  async findAll(companyId: string) {
    const users = await this.prisma.user.findMany({
      where: { companyId },
      include: this.userInclude,
      orderBy: { createdAt: 'desc' },
    });
    return users.map((u) => this.mapUser(u));
  }

  async getStats(companyId: string) {
    const users = await this.prisma.user.findMany({
      where: { companyId },
      select: {
        isActive: true,
        role: { select: { name: true, isSuperAdmin: true } },
      },
    });
    let active = 0;
    let inactive = 0;
    let admins = 0;
    for (const u of users) {
      if (u.isActive) active += 1;
      else inactive += 1;
      const roleNorm = this.normalizeRole(u.role?.name || '');
      if (u.role?.isSuperAdmin || roleNorm === 'ADMIN' || roleNorm === 'SUPER_ADMIN') {
        admins += 1;
      }
    }
    return {
      total: users.length,
      active,
      inactive,
      admins,
    };
  }

  private async assertActorDominatesRole(
    actor: AuthenticatedUser,
    targetRoleId: string,
    message: string,
  ) {
    if (this.normalizeRole(actor.roleName) === 'SUPER_ADMIN') {
      return;
    }
    const [actorPerms, targetPerms] = await Promise.all([
      this.prisma.rolePermission.findMany({
        where: { roleId: actor.roleId },
        include: { permission: { select: { module: true, action: true } } },
      }),
      this.prisma.rolePermission.findMany({
        where: { roleId: targetRoleId },
        include: { permission: { select: { module: true, action: true } } },
      }),
    ]);
    const actorSet = new Set(
      actorPerms.map((p) => `${p.permission.module}:${p.permission.action}`),
    );
    for (const tp of targetPerms) {
      const key = `${tp.permission.module}:${tp.permission.action}`;
      if (!actorSet.has(key)) {
        throw new ForbiddenException(message);
      }
    }
  }

  async create(companyId: string, actor: AuthenticatedUser, dto: CreateUserDto, ipAddress?: string | null) {
    await this.validateRoleAndBranch(companyId, actor, dto.roleId, dto.branchId);
    await this.assertActorDominatesRole(
      actor,
      dto.roleId,
      'Cannot create a user with a role that has permissions you do not hold',
    );

    const existingEmail = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });
    if (existingEmail) {
      throw new ConflictException('A user with this email already exists');
    }

    const { firstName, lastName } = this.splitName(dto.name);
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const isActive = (dto.status ?? 'Active') === 'Active';

    const created = await this.prisma.user.create({
      data: {
        companyId,
        roleId: dto.roleId,
        branchId: dto.branchId || null,
        email: dto.email,
        passwordHash,
        firstName,
        lastName,
        isActive,
      },
      include: this.userInclude,
    });

    const mapped = this.mapUser(created);
    await this.auditLogsService.log({
      companyId,
      userId: actor.id,
      actorName: actor.email,
      action: 'USER_CREATED',
      module: 'User Management',
      recordId: mapped.id,
      details: `Created user ${mapped.name} (${mapped.email}) with role ${mapped.role}`,
      ipAddress,
    });
    return mapped;
  }

  async update(companyId: string, actor: AuthenticatedUser, id: string, dto: UpdateUserDto, ipAddress?: string | null, auditAction = 'USER_UPDATED') {
    const existing = await this.prisma.user.findFirst({
      where: { id, companyId },
      include: { role: { select: { id: true, name: true, isSuperAdmin: true } } },
    });
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    if (this.isSuperAdminRole(existing.role) && this.normalizeRole(actor.roleName) !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only SUPER_ADMIN can modify a SUPER_ADMIN user');
    }
    if (dto.roleId !== undefined && id === actor.id && this.normalizeRole(actor.roleName) !== 'SUPER_ADMIN') {
      throw new ForbiddenException('You cannot change your own role');
    }
    await this.assertActorDominatesRole(
      actor,
      existing.roleId,
      'Cannot modify a user whose role has permissions you do not hold',
    );
    if (dto.roleId !== undefined) {
      await this.assertActorDominatesRole(
        actor,
        dto.roleId,
        'Cannot assign a role with permissions you do not hold',
      );
    }

    const nextRole = await this.validateRoleAndBranch(companyId, actor, dto.roleId, dto.branchId);

    if (dto.email && dto.email !== existing.email) {
      const dup = await this.prisma.user.findUnique({
        where: { email: dto.email },
        select: { id: true },
      });
      if (dup) {
        throw new ConflictException('A user with this email already exists');
      }
    }

    if (dto.roleId && dto.roleId !== existing.roleId && id === actor.id) {
      throw new BadRequestException('You cannot change your own role');
    }

    const nextIsActive =
      dto.status !== undefined ? dto.status === 'Active' : existing.isActive;

    if (!nextIsActive && id === actor.id) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    const wasSuperAdmin = this.isSuperAdminRole(existing.role);
    const willBeSuperAdmin = nextRole ? this.isSuperAdminRole(nextRole) : wasSuperAdmin;
    if (wasSuperAdmin && (!nextIsActive || !willBeSuperAdmin)) {
      await this.ensureNotLastSuperAdmin(companyId, id);
    }

    const nameFields = dto.name !== undefined ? this.splitName(dto.name) : {};

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...nameFields,
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.roleId !== undefined ? { roleId: dto.roleId } : {}),
        ...(dto.branchId !== undefined ? { branchId: dto.branchId || null } : {}),
        ...(dto.status !== undefined ? { isActive: nextIsActive } : {}),
      },
      include: this.userInclude,
    });

    const mapped = this.mapUser(updated);
    await this.auditLogsService.log({
      companyId,
      userId: actor.id,
      actorName: actor.email,
      action: auditAction,
      module: 'User Management',
      recordId: mapped.id,
      details: `Updated user ${mapped.name} (${mapped.email}) — role: ${mapped.role}, status: ${mapped.status}`,
      ipAddress,
    });
    return mapped;
  }

  async updateStatus(
    companyId: string,
    actor: AuthenticatedUser,
    id: string,
    status: 'Active' | 'Suspended' | 'Inactive',
    ipAddress?: string | null,
  ) {
    return this.update(companyId, actor, id, { status }, ipAddress, 'USER_STATUS_CHANGED');
  }

  async assignRole(
    companyId: string,
    actor: AuthenticatedUser,
    id: string,
    roleId: string,
    ipAddress?: string | null,
  ) {
    return this.update(companyId, actor, id, { roleId }, ipAddress, 'USER_ROLE_ASSIGNED');
  }

  async resetPassword(
    companyId: string,
    actor: AuthenticatedUser,
    id: string,
    ipAddress?: string | null,
  ) {
    const existing = await this.prisma.user.findFirst({
      where: { id, companyId },
      include: { role: { select: { name: true, isSuperAdmin: true } } },
    });
    if (!existing) {
      throw new NotFoundException('User not found');
    }
    if (this.isSuperAdminRole(existing.role) && this.normalizeRole(actor.roleName) !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only SUPER_ADMIN can reset password for a SUPER_ADMIN user');
    }
    await this.assertActorDominatesRole(
      actor,
      existing.roleId,
      'Cannot reset password for a user whose role has permissions you do not hold',
    );
    if (!existing.email) {
      throw new BadRequestException('User does not have a registered email address');
    }

    const frontendUrl = this.configService
      .get<string>('FRONTEND_URL')
      ?.trim()
      .replace(/\/+$/, '');
    if (!frontendUrl) {
      throw new InternalServerErrorException('FRONTEND_URL is not configured');
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const resetTokenExpiry = new Date(Date.now() + 30 * 60 * 1000);

    await this.prisma.user.update({
      where: { id },
      data: { resetToken: tokenHash, resetTokenExpiry },
    });

    const resetLink = `${frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const fullName = `${existing.firstName || ''} ${existing.lastName || ''}`.trim() || existing.email;

    try {
      await this.mailService.sendMail({
        to: existing.email,
        subject: 'IT ERP – Password Reset Request',
        fromName: 'IT ERP',
        text: [
          `Hello ${fullName},`,
          '',
          'An administrator has initiated a password reset for your IT ERP account.',
          'Open the link below to set a new password (valid for 30 minutes, single use):',
          resetLink,
          '',
          'If you did not expect this email, please contact your administrator.',
        ].join('\n'),
        html: `
          <p>Hello ${fullName},</p>
          <p>An administrator has initiated a password reset for your IT ERP account.</p>
          <p>Click the link below to set a new password (this link expires in 30 minutes and can only be used once):</p>
          <p><a href="${resetLink}">${resetLink}</a></p>
          <p>If you did not expect this email, please contact your administrator.</p>
        `,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'SMTP send failed';
      this.logger.error(`Failed to send password reset email for user ${existing.id}: ${msg}`);
      await this.prisma.user
        .update({
          where: { id },
          data: { resetToken: null, resetTokenExpiry: null },
        })
        .catch(() => {});
      throw new BadRequestException(
        `Failed to send password reset email: ${msg}`,
      );
    }

    await this.auditLogsService.log({
      companyId,
      userId: actor.id,
      actorName: actor.email,
      action: 'PASSWORD_RESET_LINK_SENT',
      module: 'User Management',
      recordId: existing.id,
      details: `Sent password reset link to ${existing.email}`,
      ipAddress,
    });

    return { message: `Password reset link sent to ${existing.email}` };
  }
}
