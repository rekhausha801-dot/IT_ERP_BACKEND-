import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../rbac/decorators/roles.decorator';
import { RolesGuard } from '../rbac/guards/roles.guard';
import { SuperAdminService } from './super-admin.service';

@ApiTags('Super Admin Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
@Controller('super-admin/dashboard')
export class SuperAdminController {
  constructor(private readonly superAdminService: SuperAdminService) {}

  @Get('overview')
  getOverview(@Query('companyId') companyId?: string) {
    return this.superAdminService.getOverview(companyId);
  }

  @Get('company-statistics')
  getCompanyStatistics(@Query('companyId') companyId?: string) {
    return this.superAdminService.getCompanyStatistics(companyId);
  }

  @Get('attendance-statistics')
  getAttendanceStatistics(@Query('companyId') companyId?: string) {
    return this.superAdminService.getAttendanceStatistics(companyId);
  }

  @Get('payroll-statistics')
  getPayrollStatistics(@Query('companyId') companyId?: string) {
    return this.superAdminService.getPayrollStatistics(companyId);
  }

  @Get('recent-activities')
  getRecentActivities(@Query('companyId') companyId?: string) {
    return this.superAdminService.getRecentActivities(companyId);
  }

  @Get('pending-approvals')
  getPendingApprovals(@Query('companyId') companyId?: string) {
    return this.superAdminService.getPendingApprovals(companyId);
  }
}
