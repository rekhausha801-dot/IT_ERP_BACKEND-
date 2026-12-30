import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../rbac/decorators/roles.decorator';
import { RolesGuard } from '../rbac/guards/roles.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import { SuperAdminService } from './super-admin.service';

@ApiTags('Super Admin Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
@Controller('super-admin/dashboard')
export class SuperAdminController {
  constructor(private readonly superAdminService: SuperAdminService) {}

  @Get('overview')
  getOverview(@CurrentUser() user: AuthenticatedUser) {
    return this.superAdminService.getOverview(user.companyId);
  }

  @Get('monitoring')
  getMonitoring(@CurrentUser() user: AuthenticatedUser) {
    return this.superAdminService.getMonitoring(user.companyId);
  }

  @Get('company-statistics')
  getCompanyStatistics(@CurrentUser() user: AuthenticatedUser) {
    return this.superAdminService.getCompanyStatistics(user.companyId);
  }

  @Get('attendance-statistics')
  getAttendanceStatistics(@CurrentUser() user: AuthenticatedUser) {
    return this.superAdminService.getAttendanceStatistics(user.companyId);
  }

  @Get('payroll-statistics')
  getPayrollStatistics(@CurrentUser() user: AuthenticatedUser) {
    return this.superAdminService.getPayrollStatistics(user.companyId);
  }

  @Get('recent-activities')
  getRecentActivities(@CurrentUser() user: AuthenticatedUser) {
    return this.superAdminService.getRecentActivities(user.companyId);
  }

  @Get('pending-approvals')
  getPendingApprovals(@CurrentUser() user: AuthenticatedUser) {
    return this.superAdminService.getPendingApprovals(user.companyId);
  }
}
