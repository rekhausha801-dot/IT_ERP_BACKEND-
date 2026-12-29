import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../rbac/decorators/require-permission.decorator';
import { PermissionGuard } from '../rbac/guards/permission.guard';
import { RolesGuard } from '../rbac/guards/roles.guard';
import { ReportsOverviewQueryDto } from './dto/reports.dto';
import { ReportsService } from './reports.service';

@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('filters')
  @RequirePermission('reports', 'view')
  getFilterOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.getFilterOptions(user);
  }

  @Get('overview')
  @RequirePermission('reports', 'view')
  getOverview(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getOverview(user, query);
  }

  @Get('overview/export')
  @RequirePermission('reports', 'export')
  async exportOverview(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const overview = await this.reportsService.getOverview(user, query);
    return {
      isProjectManagerScope: overview.isProjectManagerScope,
      rows: overview.exportRows,
    };
  }

  @Get('projects')
  @RequirePermission('reports', 'view')
  getProjects(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getProjectReports(user, query);
  }

  @Get('projects/export')
  @RequirePermission('reports', 'export')
  async exportProjects(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const data = await this.reportsService.getProjectReports(user, query);
    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: data.exportRows,
    };
  }

  @Get('clients')
  @RequirePermission('reports', 'view')
  getClients(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getClientReports(user, query);
  }

  @Get('clients/export')
  @RequirePermission('reports', 'export')
  async exportClients(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const data = await this.reportsService.getClientReports(user, query);
    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: data.exportRows,
    };
  }

  @Get('developers')
  @RequirePermission('reports', 'view')
  getDevelopers(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getDeveloperReports(user, query);
  }

  @Get('developers/export')
  @RequirePermission('reports', 'export')
  async exportDevelopers(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const data = await this.reportsService.getDeveloperReports(user, query);
    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: data.exportRows,
    };
  }

  @Get('tasks')
  @RequirePermission('reports', 'view')
  getTasks(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getTaskReports(user, query);
  }

  @Get('tasks/export')
  @RequirePermission('reports', 'export')
  async exportTasks(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const data = await this.reportsService.getTaskReports(user, query);
    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: data.exportRows,
    };
  }

  @Get('financial')
  @RequirePermission('reports', 'view')
  getFinancial(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getFinancialReports(user, query);
  }

  @Get('financial/export')
  @RequirePermission('reports', 'export')
  async exportFinancial(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const data = await this.reportsService.getFinancialReports(user, query);
    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: data.exportRows,
    };
  }

  @Get('resources')
  @RequirePermission('reports', 'view')
  getResources(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getResourceReports(user, query);
  }

  @Get('resources/export')
  @RequirePermission('reports', 'export')
  async exportResources(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const data = await this.reportsService.getResourceReports(user, query);
    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: data.exportRows,
    };
  }

  @Get('it-ops')
  @RequirePermission('reports', 'view')
  getItOps(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    return this.reportsService.getItOpsReports(user, query);
  }

  @Get('it-ops/export')
  @RequirePermission('reports', 'export')
  async exportItOps(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto,
  ) {
    const data = await this.reportsService.getItOpsReports(user, query);
    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: data.exportRows,
    };
  }

  @Get('custom')
  @RequirePermission('reports', 'view')
  getCustom(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto & { category?: string; status?: string },
  ) {
    return this.reportsService.getCustomReports(user, query);
  }

  @Get('custom/export')
  @RequirePermission('reports', 'export')
  exportCustom(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReportsOverviewQueryDto & { category?: string; status?: string },
  ) {
    return this.reportsService.getCustomReports(user, query);
  }
}
