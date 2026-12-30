import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../rbac/decorators/require-permission.decorator';
import { PermissionGuard } from '../rbac/guards/permission.guard';
import { RolesGuard } from '../rbac/guards/roles.guard';
import { ReviewPerformanceDto } from './dto/performance.dto';
import { PerformanceService } from './performance.service';

@ApiTags('Performance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Controller('performance')
export class PerformanceController {
  constructor(private readonly performanceService: PerformanceService) {}

  @Get()
  @RequirePermission('performance', 'view')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('reviewCycle') reviewCycle?: string,
  ) {
    return this.performanceService.findAll(user, reviewCycle);
  }

  @Get('me')
  findMyReview(@CurrentUser() user: AuthenticatedUser) {
    return this.performanceService.findMyReview(user);
  }

  @Put(':employeeId/review')
  @RequirePermission('performance', 'edit')
  reviewEmployee(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId') employeeId: string,
    @Body() dto: ReviewPerformanceDto,
  ) {
    return this.performanceService.reviewEmployee(user, employeeId, dto);
  }
}
