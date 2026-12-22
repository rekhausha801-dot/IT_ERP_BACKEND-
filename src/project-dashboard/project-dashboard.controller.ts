import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ProjectDashboardService } from './project-dashboard.service';
import { ProjectDashboardFilterDto } from './dto/project-dashboard.dto';

type AuthUser = { id: string; companyId: string; role?: { name?: string } };

@ApiTags('Project Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('project-dashboard')
export class ProjectDashboardController {
  constructor(private readonly service: ProjectDashboardService) {}

  @Get('filters')
  getFilters(@CurrentUser() user: AuthUser) {
    return this.service.getFilters(user.companyId, user.id, user.role?.name);
  }

  @Get('summary')
  getSummary(@CurrentUser() user: AuthUser, @Query() query: ProjectDashboardFilterDto) {
    return this.service.getSummary(user.companyId, user.id, user.role?.name, query);
  }

  @Get('task-overview')
  getTaskOverview(@CurrentUser() user: AuthUser, @Query() query: ProjectDashboardFilterDto) {
    return this.service.getTaskOverview(user.companyId, user.id, user.role?.name, query);
  }

  @Get('team-performance')
  getTeamPerformance(@CurrentUser() user: AuthUser, @Query() query: ProjectDashboardFilterDto) {
    return this.service.getTeamPerformance(user.companyId, user.id, user.role?.name, query);
  }

  @Get('timeline')
  getTimeline(@CurrentUser() user: AuthUser, @Query() query: ProjectDashboardFilterDto) {
    return this.service.getTimeline(user.companyId, user.id, user.role?.name, query);
  }

  @Get('activities')
  getActivities(@CurrentUser() user: AuthUser, @Query() query: ProjectDashboardFilterDto) {
    return this.service.getActivities(user.companyId, user.id, user.role?.name, query);
  }

  @Get('progress')
  getProgress(@CurrentUser() user: AuthUser, @Query() query: ProjectDashboardFilterDto) {
    return this.service.getProgress(user.companyId, user.id, user.role?.name, query);
  }
}
