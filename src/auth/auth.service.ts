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
import { PrismaService } from '../prisma/prisma.service';
import {
  ChangePasswordDto,
  EmployeeLoginDto,
  ForgotPasswordDto,
  RefreshTokenDto,
  ResetPasswordDto,
  SetPasswordDto,
} from './dto/auth.dto';
import { JwtPayload } from './strategies/jwt.strategy';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditLogsService: AuditLogsService,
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

    const allowedModules = Array.from(
      new Set(user.role.rolePermissions.map((rp) => rp.permission.module)),
    );

    return {
      ...tokens,
      user: {
        id: user.id,
        name: `${user.firstName} ${user.lastName}`.trim(),
        email: user.email,
        loginId: user.loginId,
        role: user.role.name,
        avatar: user.avatar,
        companyId: user.companyId,
        status: user.isActive ? 'Active' : 'Inactive',
        employeeId: user.employee?.id ?? null,
      },
      allowedModules,
    };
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

    const allowedModules = Array.from(
      new Set(user.role.rolePermissions.map((rp) => rp.permission.module)),
    );

    return {
      user: {
        id: user.id,
        name: `${user.firstName} ${user.lastName}`.trim(),
        email: user.email,
        loginId: user.loginId,
        role: user.role.name,
        avatar: user.avatar,
        companyId: user.companyId,
        status: user.isActive ? 'Active' : 'Inactive',
        employeeId: user.employee?.id ?? null,
      },
      company: user.company,
      allowedModules,
    };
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

    if (!user) {
      return { message: 'If the account exists, a reset token has been generated' };
    }

    const resetToken = randomBytes(32).toString('hex');
    const resetTokenExpiry = new Date(Date.now() + 60 * 60 * 1000);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { resetToken, resetTokenExpiry },
    });

    return {
      message: 'Password reset token generated',
      resetToken,
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.prisma.user.findFirst({
      where: {
        resetToken: dto.token,
        resetTokenExpiry: { gt: new Date() },
      },
    });

    if (!user) {
      throw new BadRequestException('Invalid or expired reset token');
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

    return { message: 'Password has been reset successfully' };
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
