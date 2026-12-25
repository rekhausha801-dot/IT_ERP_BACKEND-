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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { RolesGuard } from '../rbac/guards/roles.guard';
import {
  CreatePayslipDto,
  GeneratePayslipsDto,
  QueryPayslipsDto,
  UpdatePayslipDto,
  UpdatePayslipStatusDto,
} from './dto/payslip.dto';
import { PayslipsService } from './payslips.service';

@ApiTags('Payslips')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('payslips')
export class PayslipsController {
  constructor(private readonly payslipsService: PayslipsService) {}

  @Get()
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE', 'EMPLOYEE', 'TEAM_LEAD')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryPayslipsDto,
  ) {
    return this.payslipsService.findAll(user, query);
  }

  @Get(':id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE', 'EMPLOYEE', 'TEAM_LEAD')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.payslipsService.findOne(user, id);
  }

  @Post()
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePayslipDto,
  ) {
    return this.payslipsService.create(user, dto);
  }

  @Post('generate')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE')
  generate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: GeneratePayslipsDto,
  ) {
    return this.payslipsService.generateForMonth(user, dto);
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdatePayslipDto,
  ) {
    return this.payslipsService.update(user, id, dto);
  }

  @Patch(':id/status')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE')
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdatePayslipStatusDto,
  ) {
    return this.payslipsService.update(user, id, { status: dto.status });
  }
}
