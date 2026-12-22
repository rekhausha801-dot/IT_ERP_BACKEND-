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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ClientPaymentsService } from './client-payments.service';
import { CreateClientPaymentDto } from './dto/client-payment.dto';

const VIEW_ROLES = new Set([
  'ADMIN',
  'SUPER_ADMIN',
  'ACCOUNTANT',
  'FINANCE',
  'PROJECT_MANAGER',
]);

const WRITE_ROLES = new Set(['ADMIN', 'SUPER_ADMIN', 'ACCOUNTANT', 'FINANCE']);

function getNormalizedRole(user: any): string {
  const rawRole =
    user?.roleName ||
    (typeof user?.role === 'string' ? user.role : user?.role?.name || '');
  return rawRole.trim().toUpperCase().replace(/\s+/g, '_');
}

@Controller('client-payments')
@UseGuards(JwtAuthGuard)
export class ClientPaymentsController {
  constructor(private readonly clientPaymentsService: ClientPaymentsService) {}

  @Get()
  findAll(@CurrentUser() user: any) {
    if (!VIEW_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'You do not have permission to view client payments',
      );
    }
    return this.clientPaymentsService.findAll(user.companyId);
  }

  @Post()
  create(@CurrentUser() user: any, @Body() dto: CreateClientPaymentDto) {
    if (!WRITE_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'Only Admin, Super Admin, or Accountant can record client payments',
      );
    }
    return this.clientPaymentsService.create(user.companyId, dto);
  }

  @Patch(':id/cancel')
  cancel(@CurrentUser() user: any, @Param('id') id: string) {
    if (!WRITE_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'Only Admin, Super Admin, or Accountant can cancel client payments',
      );
    }
    return this.clientPaymentsService.cancel(user.companyId, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    if (!WRITE_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'Only Admin, Super Admin, or Accountant can cancel client payments',
      );
    }
    return this.clientPaymentsService.cancel(user.companyId, id);
  }
}
