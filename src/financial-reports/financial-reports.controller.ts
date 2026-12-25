import { Controller, Get, Header, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../rbac/decorators/require-permission.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { PermissionGuard } from '../rbac/guards/permission.guard';
import { RolesGuard } from '../rbac/guards/roles.guard';
import { QueryFinancialReportsDto } from './dto/financial-reports.dto';
import { FinancialReportsService } from './financial-reports.service';

@ApiTags('Financial Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
@RequirePermission('finance', 'view')
@Controller('financial-reports')
export class FinancialReportsController {
  constructor(
    private readonly financialReportsService: FinancialReportsService,
  ) {}

  @Get()
  getReport(
    @CurrentUser('companyId') companyId: string,
    @Query() query: QueryFinancialReportsDto,
  ) {
    return this.financialReportsService.getReport(companyId, query);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @CurrentUser('companyId') companyId: string,
    @Query() query: QueryFinancialReportsDto,
    @Res() res: Response,
  ) {
    const csv = await this.financialReportsService.exportCsv(companyId, query);
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="financial-report.csv"',
    );
    res.send(csv);
  }
}
