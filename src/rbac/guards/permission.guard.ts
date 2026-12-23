import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import {
  REQUIRE_PERMISSION_KEY,
  RequiredPermissionMetadata,
} from '../decorators/require-permission.decorator';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<RequiredPermissionMetadata>(
      REQUIRE_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      throw new ForbiddenException('Insufficient permissions');
    }

    const normalizedRole = user.roleName?.trim().toUpperCase().replace(/\s+/g, '_');
    if (normalizedRole === 'SUPER_ADMIN') {
      return true;
    }

    const rolePerm = await this.prisma.rolePermission.findFirst({
      where: {
        roleId: user.roleId,
        role: { isActive: true, status: 'Active' },
        permission: {
          module: required.moduleKey,
          action: required.action,
        },
      },
      select: { id: true },
    });

    if (!rolePerm) {
      throw new ForbiddenException(
        `Missing permission ${required.moduleKey}:${required.action}`,
      );
    }

    return true;
  }
}
