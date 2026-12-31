import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ChangePasswordDto,
  EmployeeLoginDto,
  ForgotPasswordDto,
  RefreshTokenDto,
  ResetPasswordDto,
  SetPasswordDto,
  UpdateProfileDto,
} from './dto/auth.dto';
import { JwtPayload } from './strategies/jwt.strategy';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditLogsService: AuditLogsService,
    private readonly mailService: MailService,
  ) {}

  private normalizeRole(roleName: string): string {
    return roleName.trim().toUpperCase().replace(/\s+/g, '_');
  }

  async employeeLogin(dto: EmployeeLoginDto, ipAddress?: string | null) {
    const identifier = (dto.email || dto.loginId || '').trim();
    if (!identifier) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { loginId: { equals: identifier, mode: 'insensitive' } },
          { email: { equals: identifier, mode: 'insensitive' } },
        ],
        ...(dto.companyId ? { companyId: dto.companyId } : {}),
      },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        },
        company: true,
        employee: true,
      },
    });

    if (!user) {
      await this.auditLogsService.log({
        companyId: dto.companyId ?? null,
        userId: null,
        actorName: identifier,
        action: 'LOGIN_FAILED',
        module: 'Auth',
        details: 'Failed login attempt (unknown account)',
        ipAddress,
      });
      console.warn('[auth.login] fail: unknown account', { identifier });
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!user.isActive) {
      await this.auditLogsService.log({
        companyId: user.companyId,
        userId: user.id,
        actorName: `${user.firstName} ${user.lastName}`.trim() || user.email,
        action: 'LOGIN_FAILED',
        module: 'Auth',
        recordId: user.id,
        details: 'Failed login attempt (inactive user)',
        ipAddress,
      });
      console.warn('[auth.login] fail: inactive user', { identifier, userId: user.id });
      throw new UnauthorizedException('Account is inactive. Please contact HR/Admin.');
    }
    if (!user.role.isActive || user.role.status !== 'Active') {
      await this.auditLogsService.log({
        companyId: user.companyId,
        userId: user.id,
        actorName: `${user.firstName} ${user.lastName}`.trim() || user.email,
        action: 'LOGIN_FAILED',
        module: 'Auth',
        recordId: user.id,
        details: 'Failed login attempt (inactive role)',
        ipAddress,
      });
      console.warn('[auth.login] fail: inactive role', { identifier, roleName: user.role?.name });
      throw new UnauthorizedException('Role is inactive. Please contact Admin.');
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isPasswordValid) {
      await this.auditLogsService.log({
        companyId: user.companyId,
        userId: user.id,
        actorName: `${user.firstName} ${user.lastName}`.trim() || user.email,
        action: 'LOGIN_FAILED',
        module: 'Auth',
        recordId: user.id,
        details: 'Failed login attempt (invalid password)',
        ipAddress,
      });
      console.warn('[auth.login] fail: invalid password', { identifier, userId: user.id });
      throw new UnauthorizedException('Invalid credentials');
    }

    const actualRole = this.normalizeRole(user.role.name);
    if (dto.selectedRole && this.normalizeRole(dto.selectedRole) !== actualRole) {
      await this.auditLogsService.log({
        companyId: user.companyId,
        userId: user.id,
        actorName: `${user.firstName} ${user.lastName}`.trim() || user.email,
        action: 'LOGIN_FAILED',
        module: 'Auth',
        recordId: user.id,
        details: 'Failed login attempt (role mismatch)',
        ipAddress,
      });
      console.warn('[auth.login] fail: role mismatch', { identifier, requestedRole: (dto as any).role, assignedRole: user.role?.name });
      throw new UnauthorizedException('Selected role does not match assigned role');
    }

    await this.auditLogsService.log({
      companyId: user.companyId,
      userId: user.id,
      actorName: `${user.firstName} ${user.lastName}`.trim() || user.email,
      action: 'LOGIN_SUCCESS',
      module: 'Auth',
      recordId: user.id,
      details: `User logged in (${user.email})`,
      ipAddress,
    });

    const tokens = await this.generateTokens({
      sub: user.id,
      email: user.email,
      companyId: user.companyId,
      roleId: user.roleId,
      roleName: user.role.name,
    });

    const rolePermissions = this.buildRolePermissions(user.role.rolePermissions);
    const allowedModules = rolePermissions
      .filter((p) => p.view)
      .map((p) => p.moduleKey);

    return {
      ...tokens,
      user: {
        id: user.id,
        name: `${user.firstName} ${user.lastName}`.trim(),
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone ?? user.employee?.phone ?? null,
        loginId: user.loginId,
        role: user.role.name,
        avatar: user.avatar,
        companyId: user.companyId,
        status: user.isActive ? 'Active' : 'Inactive',
        employeeId: user.employee?.id ?? null,
      },
      allowedModules,
      rolePermissions,
    };
  }

  private buildRolePermissions(
    entries: Array<{ permission: { module: string; action: string } }>,
  ) {
    const map = new Map<
      string,
      {
        moduleKey: string;
        view: boolean;
        create: boolean;
        edit: boolean;
        delete: boolean;
        approve: boolean;
        export: boolean;
      }
    >();
    for (const entry of entries) {
      const mod = entry.permission.module;
      const act = entry.permission.action as
        | 'view'
        | 'create'
        | 'edit'
        | 'delete'
        | 'approve'
        | 'export';
      if (!map.has(mod)) {
        map.set(mod, {
          moduleKey: mod,
          view: false,
          create: false,
          edit: false,
          delete: false,
          approve: false,
          export: false,
        });
      }
      const item = map.get(mod)!;
      if (act in item) {
        item[act] = true;
      }
    }
    return Array.from(map.values());
  }

  async refresh(dto: RefreshTokenDto) {
    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(
        dto.refreshToken,
        {
          secret: this.configService.get<string>('jwt.secret'),
        },
      );

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        include: { role: true },
      });

      if (!user || !user.isActive || !user.role?.isActive || user.role?.status !== 'Active') {
        throw new UnauthorizedException('Invalid refresh token');
      }
      const issuedAtMs =
        (payload as JwtPayload).tokenIssuedAtMs ??
        ((payload as { iat?: number }).iat ?? 0) * 1000;
      if (user.passwordChangedAt && issuedAtMs < user.passwordChangedAt.getTime()) {
        throw new UnauthorizedException('Session expired due to password change');
      }

      return this.generateTokens({
        sub: user.id,
        email: user.email,
        companyId: user.companyId,
        roleId: user.roleId,
        roleName: user.role.name,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        },
        company: true,
        employee: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const rolePermissions = this.buildRolePermissions(user.role.rolePermissions);
    const allowedModules = rolePermissions
      .filter((p) => p.view)
      .map((p) => p.moduleKey);

    return {
      user: {
        id: user.id,
        name: `${user.firstName} ${user.lastName}`.trim(),
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone ?? user.employee?.phone ?? null,
        loginId: user.loginId,
        role: user.role.name,
        avatar: user.avatar,
        companyId: user.companyId,
        status: user.isActive ? 'Active' : 'Inactive',
        employeeId: user.employee?.id ?? null,
      },
      company: user.company,
      allowedModules,
      rolePermissions,
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const updateData: { firstName?: string; lastName?: string; phone?: string | null } = {};
    if (dto.name !== undefined) {
      const parts = dto.name.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) {
        throw new BadRequestException('Name cannot be empty');
      }
      updateData.firstName = parts[0];
      updateData.lastName = parts.slice(1).join(' ');
    }
    if (dto.phone !== undefined) {
      const trimmedPhone = dto.phone.trim();
      updateData.phone = trimmedPhone || null;
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: updateData,
    });

    return this.getMe(userId);
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const isMatch = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!isMatch) {
      throw new BadRequestException('Current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, passwordChangedAt: new Date() },
    });

    return { message: 'Password updated successfully' };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: dto.email }, { loginId: dto.email }],
      },
    });

    if (!user || !user.email) {
      return {
        message: 'If the account exists, a password reset link has been sent',
      };
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const resetTokenExpiry = new Date(Date.now() + 30 * 60 * 1000);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { resetToken: tokenHash, resetTokenExpiry },
    });

    const frontendUrl = this.configService
      .get<string>('FRONTEND_URL')
      ?.trim()
      .replace(/\/+$/, '');
    if (frontendUrl) {
      const resetLink = `${frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
      await this.mailService
        .sendMail({
          to: user.email,
          subject: 'IT ERP – Password Reset Request',
          fromName: 'IT ERP',
          text: [
            `Hello ${user.firstName || 'User'},`,
            '',
            'You requested a password reset for your IT ERP account.',
            'Open the link below to set a new password (valid for 30 minutes, single use):',
            resetLink,
            '',
            'If you did not request this, you can safely ignore this email.',
          ].join('\n'),
          html: `
            <p>Hello ${user.firstName || 'User'},</p>
            <p>You requested a password reset for your IT ERP account. Click the link below to set a new password (valid for 30 minutes):</p>
            <p><a href="${resetLink}">${resetLink}</a></p>
            <p>If you did not request this, you can safely ignore this email.</p>
          `,
        })
        .catch(() => {
          // Do not leak account existence or token details
        });
    }

    return {
      message: 'If the account exists, a password reset link has been sent',
    };
  }

  async resetPassword(dto: ResetPasswordDto, ipAddress?: string | null) {
    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    const user = await this.prisma.user.findFirst({
      where: {
        resetToken: tokenHash,
        resetTokenExpiry: { gt: new Date() },
      },
    });

    if (!user) {
      throw new BadRequestException(
        'This password reset link is invalid, expired, or has already been used.',
      );
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        resetToken: null,
        resetTokenExpiry: null,
      },
    });

    await this.auditLogsService.log({
      companyId: user.companyId,
      userId: user.id,
      actorName: user.email,
      action: 'PASSWORD_RESET_COMPLETED',
      module: 'Authentication',
      recordId: user.id,
      details: `Password reset completed via email link for ${user.email}`,
      ipAddress,
    });

    return { message: 'Password has been reset successfully. Please log in with your new password.' };
  }

  async setPassword(dto: SetPasswordDto) {
    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    const record = await this.prisma.passwordSetupToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!record || record.usedAt || record.expiresAt <= new Date()) {
      throw new BadRequestException('Invalid or expired password setup token');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash, passwordChangedAt: new Date(), isActive: true },
      }),
      this.prisma.passwordSetupToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return { message: 'Password set successfully. You can now log in.' };
  }

  private async generateTokens(payload: JwtPayload) {
    const tokenPayload: JwtPayload = {
      ...payload,
      tokenIssuedAtMs: Date.now(),
    };
    const accessToken = await this.jwtService.signAsync(tokenPayload);
    const refreshToken = await this.jwtService.signAsync(tokenPayload, {
      expiresIn: '7d',
    });

    return {
      accessToken,
      refreshToken,
    };
  }
}
