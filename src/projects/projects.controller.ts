import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { RolesGuard } from '../rbac/guards/roles.guard';
import {
  CreateProjectDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './dto/project.dto';
import { ProjectsService } from './projects.service';

@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  findAll(
    @CurrentUser('companyId') companyId: string,
    @Query() query: ProjectQueryDto,
  ) {
    return this.projectsService.findAll(companyId, query);
  }

  @Get('managers')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'PROJECT_MANAGER', 'CLIENT_RELATIONSHIP_MANAGER')
  getManagers(@CurrentUser('companyId') companyId: string) {
    return this.projectsService.getManagers(companyId);
  }

  @Get(':projectId/members')
  getMembers(
    @CurrentUser('companyId') companyId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getMembers(companyId, projectId);
  }

  @Get(':id')
  findOne(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.projectsService.findOne(companyId, id);
  }

  @Post()
  create(
    @CurrentUser('companyId') companyId: string,
    @Body() dto: CreateProjectDto,
  ) {
    return this.projectsService.create(companyId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.update(companyId, id, dto);
  }

  @Patch(':id/status')
  updateStatus(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body('status') status: string,
  ) {
    return this.projectsService.updateStatus(companyId, id, status);
  }

  @Patch(':id/archive')
  archive(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.projectsService.archive(companyId, id);
  }

  @Patch(':id/restore')
  restore(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.projectsService.restore(companyId, id);
  }
}
