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
import { CurrentUser } from '../common/decorators/current-user.decorator';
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

  @Get(':id')
  findOne(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.enquiriesService.findOne(companyId, id);
  }

  @Post()
  create(
    @CurrentUser('companyId') companyId: string,
    @Body() dto: CreateEnquiryDto,
  ) {
    return this.enquiriesService.create(companyId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body() dto: UpdateEnquiryDto,
  ) {
    return this.enquiriesService.update(companyId, id, dto);
  }

  @Patch(':id/status')
  updateStatus(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body('status') status: EnquiryStatus,
  ) {
    return this.enquiriesService.updateStatus(companyId, id, status, userId);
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
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.enquiriesService.convertToProject(companyId, id);
  }
}
