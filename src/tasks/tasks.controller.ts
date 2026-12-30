import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { TasksService } from './tasks.service';
import { CreateTaskDto, UpdateMyTaskStatusDto, UpdateTaskDto } from './dto/task.dto';

type AuthUser = {
  id: string;
  companyId: string;
  employeeId?: string | null;
  email?: string;
  firstName?: string;
  lastName?: string;
  roleName?: string;
  role?: string | { name?: string };
};

const MANAGER_ROLES = new Set(['ADMIN', 'SUPER_ADMIN', 'HR', 'HR_MANAGER', 'PROJECT_MANAGER']);

@ApiTags('Tasks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  private assertManagerRole(user: AuthUser): string {
    const rawRole =
      user.roleName || (typeof user.role === 'string' ? user.role : user.role?.name || '');
    const roleName = rawRole.trim().toUpperCase().replace(/\s+/g, '_');
    if (!MANAGER_ROLES.has(roleName)) {
      throw new ForbiddenException('Insufficient role permissions for task management');
    }
    return roleName;
  }

  @Get('my')
  findMyTasks(@CurrentUser() user: AuthUser) {
    return this.tasksService.findMyTasks(user.companyId, user.employeeId);
  }

  @Patch(':id/my-status')
  updateMyTaskStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateMyTaskStatusDto,
  ) {
    return this.tasksService.updateMyTaskStatus(
      user.companyId,
      user.employeeId,
      id,
      dto.status,
      user.id,
    );
  }

  @Get()
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('projectId') projectId?: string,
    @Query('milestoneId') milestoneId?: string,
  ) {
    const roleName = this.assertManagerRole(user);
    return this.tasksService.findAll(user.companyId, projectId, milestoneId, user.id, roleName);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTaskDto) {
    const roleName = this.assertManagerRole(user);
    const assignerName =
      `${user.firstName || ''} ${user.lastName || ''}`.trim() ||
      user.email ||
      'Manager';
    return this.tasksService.create(user.companyId, dto, assignerName, user.id, roleName);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
  ) {
    const roleName = this.assertManagerRole(user);
    const assignerName =
      `${user.firstName || ''} ${user.lastName || ''}`.trim() ||
      user.email ||
      'Manager';
    return this.tasksService.update(user.companyId, id, dto, assignerName, user.id, roleName);
  }
}
