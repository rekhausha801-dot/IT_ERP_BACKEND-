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
import { EnquiryStatus } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import {
  CreateEnquiryDto,
  EnquiryQueryDto,
  UpdateEnquiryDto,
} from './dto/enquiry.dto';
import { EnquiriesService } from './enquiries.service';

@ApiTags('Enquiries')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('enquiries')
export class EnquiriesController {
  constructor(private readonly enquiriesService: EnquiriesService) {}

  @Get()
  findAll(
    @CurrentUser('companyId') companyId: string,
    @Query() query: EnquiryQueryDto,
  ) {
    return this.enquiriesService.findAll(companyId, query);
  }

  @Get('stats')
  getStats(@CurrentUser('companyId') companyId: string) {
    return this.enquiriesService.getStats(companyId);
  }

  @Get(':id')
  findOne(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.enquiriesService.findOne(companyId, id);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEnquiryDto,
  ) {
    return this.enquiriesService.create(user.companyId, dto, user);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEnquiryDto,
  ) {
    return this.enquiriesService.update(user.companyId, id, dto, user);
  }

  @Patch(':id/status')
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('status') status: EnquiryStatus,
    @Body('projectManagerId') projectManagerId?: string,
  ) {
    return this.enquiriesService.updateStatus(
      user.companyId,
      id,
      status,
      user,
      projectManagerId,
    );
  }

  @Patch(':id/assign')
  assignEmployee(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body('assignedEmployeeId') assignedEmployeeId: string,
  ) {
    return this.enquiriesService.assignEmployee(
      companyId,
      id,
      assignedEmployeeId,
    );
  }

  @Post(':id/convert-to-project')
  convertToProject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('projectManagerId') projectManagerId?: string,
  ) {
    return this.enquiriesService.convertToProject(
      user.companyId,
      id,
      user,
      projectManagerId,
    );
  }
}
