import { Body, Controller, Get, Headers, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { RolesGuard } from '../rbac/guards/roles.guard';
import { CompanyProfileService } from './company-profile.service';
import { UpsertCompanyProfileDto } from './dto/company-profile.dto';

@ApiTags('Company Profile')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('company-profile')
export class CompanyProfileController {
  constructor(private readonly companyProfileService: CompanyProfileService) {}

  @Get()
  getProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.companyProfileService.resolveCompanyId(user, headerCompanyId);
    return this.companyProfileService.getProfile(companyId);
  }

  @Put()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN')
  upsertProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertCompanyProfileDto,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.companyProfileService.resolveCompanyId(user, headerCompanyId);
    return this.companyProfileService.upsertProfile(companyId, dto);
  }
}
