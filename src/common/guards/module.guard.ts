import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRE_MODULE_KEY } from '../decorators/require-module.decorator';

@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredModule = this.reflector.getAllAndOverride<string>(
      REQUIRE_MODULE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredModule) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user) return false;

    const roleName = String(
      user?.role?.name ||
        (typeof user?.role === 'string' ? user.role : '') ||
        user?.roleName ||
        '',
    )
      .toUpperCase()
      .replace(/[\s-]+/g, '_');

    if (
      user?.isSuperAdmin === true ||
      user?.role?.isSuperAdmin === true ||
      ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN'].includes(roleName) ||
      (['HR_MANAGER', 'HR'].includes(roleName) &&
        requiredModule === 'EMPLOYEE_MANAGEMENT')
    ) {
      return true;
    }

    const perms: string[] = Array.isArray(user?.modulePermissions)
      ? user.modulePermissions
      : [];
    if (!perms.includes(requiredModule)) {
      throw new ForbiddenException(
        `Access denied: missing permission for module ${requiredModule}`,
      );
    }
    return true;
  }
}
