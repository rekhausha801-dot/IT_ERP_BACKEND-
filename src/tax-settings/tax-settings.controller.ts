import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { extractClientIp } from '../common/utils/client-ip.util';
import { RequirePermission } from '../rbac/decorators/require-permission.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { PermissionGuard } from '../rbac/guards/permission.guard';
import { RolesGuard } from '../rbac/guards/roles.guard';
import { UpsertTaxSettingsDto } from './dto/tax-settings.dto';
import { TaxSettingsService } from './tax-settings.service';

@ApiTags('Tax Settings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Roles('SUPER_ADMIN')
@Controller('tax-settings')
export class TaxSettingsController {
  constructor(private readonly taxSettingsService: TaxSettingsService) {}

  @Get()
  @RequirePermission('settings', 'view')
  get(@CurrentUser('companyId') companyId: string) {
    return this.taxSettingsService.get(companyId);
  }

  @Put()
  @RequirePermission('settings', 'edit')
  upsert(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertTaxSettingsDto,
    @Req() req: Request,
  ) {
    return this.taxSettingsService.upsert(user.companyId, dto, user, extractClientIp(req));
  }
}
