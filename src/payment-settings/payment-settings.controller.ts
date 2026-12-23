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
import { UpsertPaymentSettingsDto } from './dto/payment-settings.dto';
import { PaymentSettingsService } from './payment-settings.service';

@ApiTags('Payment Settings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Roles('SUPER_ADMIN')
@Controller('payment-settings')
export class PaymentSettingsController {
  constructor(private readonly paymentSettingsService: PaymentSettingsService) {}

  @Get()
  @RequirePermission('settings', 'view')
  get(@CurrentUser('companyId') companyId: string) {
    return this.paymentSettingsService.get(companyId);
  }

  @Put()
  @RequirePermission('settings', 'edit')
  upsert(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertPaymentSettingsDto,
    @Req() req: Request,
  ) {
    return this.paymentSettingsService.upsert(user.companyId, dto, user, extractClientIp(req));
  }
}
