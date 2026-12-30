import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';

export interface JwtPayload {
  sub: string;
  email: string;
  companyId: string;
  roleId: string;
  roleName: string;
  iat?: number;
  tokenIssuedAtMs?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const secret = configService.get<string>('jwt.secret');
    if (!secret) {
      throw new Error('JWT_SECRET is not configured');
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { role: true, employee: { select: { id: true } } },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is inactive or not found');
    }
    if (!user.role || !user.role.isActive || user.role.status !== 'Active') {
      throw new UnauthorizedException('Role is inactive. Please contact Admin.');
    }
    const issuedAtMs = payload.tokenIssuedAtMs ?? (payload.iat ? payload.iat * 1000 : 0);
    if (user.passwordChangedAt && issuedAtMs < user.passwordChangedAt.getTime()) {
      throw new UnauthorizedException('Session expired due to password change');
    }

    return {
      id: user.id,
      email: user.email,
      loginId: user.loginId,
      firstName: user.firstName,
      lastName: user.lastName,
      companyId: user.companyId,
      roleId: user.roleId,
      roleName: user.role.name,
      employeeId: user.employee?.id ?? null,
    } as any;
  }
}
