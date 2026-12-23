import { Controller, ForbiddenException, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ClientReportsService } from './client-reports.service';

const ALLOWED_ROLES = new Set([
  'ADMIN',
  'SUPER_ADMIN',
  'ACCOUNTANT',
  'FINANCE',
  'PROJECT_MANAGER',
]);

function getNormalizedRole(user: any): string {
  const rawRole =
    user?.roleName ||
    (typeof user?.role === 'string' ? user.role : user?.role?.name || '');
  return rawRole.trim().toUpperCase().replace(/\s+/g, '_');
}

@Controller('client-reports')
@UseGuards(JwtAuthGuard)
export class ClientReportsController {
  constructor(private readonly clientReportsService: ClientReportsService) {}

  @Get()
  getReport(@CurrentUser() user: any) {
    if (!ALLOWED_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'You do not have permission to view client reports',
      );
    }
    return this.clientReportsService.getReport(user.companyId);
  }
}
