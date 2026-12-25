import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AccountsReceivableService } from './accounts-receivable.service';
import {
  QueryAccountsReceivableDto,
  UpdateReceivableDto,
} from './dto/accounts-receivable.dto';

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

@Controller('accounts-receivable')
@UseGuards(JwtAuthGuard)
export class AccountsReceivableController {
  constructor(
    private readonly accountsReceivableService: AccountsReceivableService,
  ) {}

  @Get()
  findAll(
    @CurrentUser() user: any,
    @Query() query: QueryAccountsReceivableDto,
  ) {
    if (!VIEW_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'You do not have permission to view accounts receivable',
      );
    }
    return this.accountsReceivableService.findAll(user.companyId, query);
  }

  @Get('export')
  async exportCsv(
    @CurrentUser() user: any,
    @Query() query: QueryAccountsReceivableDto,
    @Res() res: Response,
  ) {
    if (!VIEW_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'You do not have permission to export accounts receivable',
      );
    }
    const csv = await this.accountsReceivableService.exportCsv(
      user.companyId,
      query,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="accounts-receivable.csv"',
    );
    res.send(csv);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: UpdateReceivableDto,
  ) {
    if (!WRITE_ROLES.has(getNormalizedRole(user))) {
      throw new ForbiddenException(
        'Only Admin, Super Admin, or Accountant can update receivables',
      );
    }
    return this.accountsReceivableService.update(user.companyId, id, dto);
  }
}
