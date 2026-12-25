import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateCandidateDto, UpdateCandidateDto } from './dto/recruitment.dto';
import { RecruitmentService } from './recruitment.service';

function isHrOrAdminRole(role: string | undefined): boolean {
  const r = (role || '').trim().toUpperCase().replace(/\s+/g, '_');
  return ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN', 'COMPANY_ADMIN', 'HR_MANAGER', 'HR'].includes(r);
}

@ApiTags('Recruitment')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('recruitment')
export class RecruitmentController {
  constructor(private readonly recruitmentService: RecruitmentService) {}

  @Get('candidates')
  listCandidates(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can view candidates');
    }
    return this.recruitmentService.listCandidates(companyId);
  }

  @Post('candidates')
  createCandidate(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: CreateCandidateDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can enroll candidates');
    }
    return this.recruitmentService.createCandidate(companyId, dto);
  }

  @Patch('candidates/:id')
  updateCandidate(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateCandidateDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can update candidates');
    }
    return this.recruitmentService.updateCandidate(companyId, id, dto);
  }

  @Delete('candidates/:id')
  deleteCandidate(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can delete candidates');
    }
    return this.recruitmentService.deleteCandidate(companyId, id);
  }

  @Post('candidates/:id/onboard')
  onboardCandidate(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can onboard candidates');
    }
    return this.recruitmentService.onboardCandidate(companyId, id);
  }
}
