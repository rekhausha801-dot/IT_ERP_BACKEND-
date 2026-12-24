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
import { ClientInvoicesService } from './client-invoices.service';
import { CreateClientInvoiceDto } from './dto/client-invoice.dto';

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

@Controller('client-invoices')
@UseGuards(JwtAuthGuard)
export class ClientInvoicesController {
  constructor(private readonly clientInvoicesService: ClientInvoicesService) {}

  @Get()
  findAll(@CurrentUser() user: any) {
    if (!VIEW_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'You do not have permission to view client invoices',
      );
    }
    return this.clientInvoicesService.findAll(user.companyId);
  }

  @Get('defaults')
  getDefaults(@CurrentUser() user: any) {
    if (!VIEW_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'You do not have permission to view client invoices',
      );
    }
    return this.clientInvoicesService.getDefaults(user.companyId);
  }

  @Post()
  create(@CurrentUser() user: any, @Body() dto: CreateClientInvoiceDto) {
    if (!WRITE_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'Only Admin, Super Admin, or Accountant can create client invoices',
      );
    }
    return this.clientInvoicesService.create(user.companyId, dto);
  }

  @Patch(':id/cancel')
  cancel(@CurrentUser() user: any, @Param('id') id: string) {
    if (!WRITE_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'Only Admin, Super Admin, or Accountant can cancel client invoices',
      );
    }
    return this.clientInvoicesService.cancel(user.companyId, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    if (!WRITE_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'Only Admin, Super Admin, or Accountant can cancel client invoices',
      );
    }
    return this.clientInvoicesService.cancel(user.companyId, id);
  }
}
