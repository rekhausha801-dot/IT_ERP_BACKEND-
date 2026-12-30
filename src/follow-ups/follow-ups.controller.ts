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
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { RolesGuard } from '../rbac/guards/roles.guard';
import {
  CancelFollowUpDto,
  CreateCommunicationDto,
  CreateFollowUpDto,
  FollowUpQueryDto,
  UpdateFollowUpDto,
} from './dto/follow-up.dto';
import { FollowUpsService } from './follow-ups.service';

@ApiTags('Follow-ups')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN', 'ADMIN', 'PROJECT_MANAGER', 'CLIENT_RELATIONSHIP_MANAGER')
@Controller('follow-ups')
export class FollowUpsController {
  constructor(private readonly followUpsService: FollowUpsService) {}

  @Get()
  findAll(
    @CurrentUser('companyId') companyId: string,
    @Query() query: FollowUpQueryDto,
  ) {
    return this.followUpsService.findAll(companyId, query);
  }

  @Get('stats')
  getStats(@CurrentUser('companyId') companyId: string) {
    return this.followUpsService.getStats(companyId);
  }

  @Get('upcoming')
  findUpcoming(@CurrentUser('companyId') companyId: string) {
    return this.followUpsService.findUpcoming(companyId);
  }

  @Get('overdue')
  findOverdue(@CurrentUser('companyId') companyId: string) {
    return this.followUpsService.findOverdue(companyId);
  }

  @Get(':id')
  findOne(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.followUpsService.findOne(companyId, id);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateFollowUpDto,
  ) {
    return this.followUpsService.create(user.companyId, user.id, dto, user);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateFollowUpDto,
  ) {
    return this.followUpsService.update(user.companyId, id, dto, user);
  }

  @Patch(':id/assign')
  assignEmployee(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body('assignedEmployeeId') assignedEmployeeId: string,
  ) {
    return this.followUpsService.assignEmployee(
      companyId,
      id,
      assignedEmployeeId,
    );
  }

  @Patch(':id/complete')
  complete(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.followUpsService.complete(companyId, id);
  }

  @Patch(':id/cancel')
  cancel(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body() dto: CancelFollowUpDto,
  ) {
    return this.followUpsService.cancel(companyId, id, dto.cancelReason);
  }
}

@ApiTags('Communications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('communications')
export class CommunicationsController {
  constructor(private readonly followUpsService: FollowUpsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCommunicationDto,
  ) {
    return this.followUpsService.createCommunication(
      user.companyId,
      user.id,
      dto,
    );
  }

  @Get('client/:clientId')
  getByClient(
    @CurrentUser('companyId') companyId: string,
    @Param('clientId') clientId: string,
  ) {
    return this.followUpsService.getCommunicationsByClient(companyId, clientId);
  }

  @Get('enquiry/:enquiryId')
  getByEnquiry(
    @CurrentUser('companyId') companyId: string,
    @Param('enquiryId') enquiryId: string,
  ) {
    return this.followUpsService.getCommunicationsByEnquiry(
      companyId,
      enquiryId,
    );
  }

  @Get('project/:projectId')
  getByProject(
    @CurrentUser('companyId') companyId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.followUpsService.getCommunicationsByProject(
      companyId,
      projectId,
    );
  }

  @Get(':id')
  getOne(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.followUpsService.getCommunicationById(companyId, id);
  }
}
