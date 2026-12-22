import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { MilestonesService } from './milestones.service';
import { CreateMilestoneDto, UpdateMilestoneDto } from './dto/milestone.dto';

@ApiTags('Milestones')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('milestones')
export class MilestonesController {
  constructor(private readonly milestonesService: MilestonesService) {}

  @Get()
  findAll(@CurrentUser() user: { companyId: string }, @Query('projectId') projectId?: string) {
    return this.milestonesService.findAll(user.companyId, projectId);
  }

  @Post()
  create(@CurrentUser() user: { companyId: string }, @Body() dto: CreateMilestoneDto) {
    return this.milestonesService.create(user.companyId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: { companyId: string },
    @Param('id') id: string,
    @Body() dto: UpdateMilestoneDto,
  ) {
    return this.milestonesService.update(user.companyId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { companyId: string }, @Param('id') id: string) {
    return this.milestonesService.remove(user.companyId, id);
  }
}
