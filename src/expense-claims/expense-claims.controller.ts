import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../rbac/decorators/require-permission.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { PermissionGuard } from '../rbac/guards/permission.guard';
import { RolesGuard } from '../rbac/guards/roles.guard';
import {
  CreateExpenseClaimDto,
  RejectExpenseClaimDto,
} from './dto/expense-claim.dto';
import { ExpenseClaimsService } from './expense-claims.service';

@ApiTags('Expense Claims')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Controller('expense-claims')
export class ExpenseClaimsController {
  constructor(private readonly expenseClaimsService: ExpenseClaimsService) {}

  @Get()
  @Roles(
    'SUPER_ADMIN',
    'ADMIN',
    'COMPANY_ADMIN',
    'FINANCE',
    'HR_MANAGER',
    'PROJECT_MANAGER',
    'EMPLOYEE',
    'TEAM_LEAD',
  )
  @RequirePermission('expenses', 'view')
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.expenseClaimsService.findAll(user);
  }

  @Post()
  @Roles(
    'SUPER_ADMIN',
    'ADMIN',
    'COMPANY_ADMIN',
    'FINANCE',
    'HR_MANAGER',
    'PROJECT_MANAGER',
    'EMPLOYEE',
    'TEAM_LEAD',
  )
  @RequirePermission('expenses', 'create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateExpenseClaimDto,
  ) {
    return this.expenseClaimsService.create(user, dto);
  }

  @Patch(':id/approve')
  @Roles('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'FINANCE', 'HR_MANAGER')
  @RequirePermission('expenses', 'approve')
  approve(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenseClaimsService.approve(user, id);
  }

  @Patch(':id/reject')
  @Roles('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'FINANCE', 'HR_MANAGER')
  @RequirePermission('expenses', 'approve')
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RejectExpenseClaimDto,
  ) {
    return this.expenseClaimsService.reject(user, id, dto);
  }

  @Patch(':id/mark-paid')
  @Roles('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'FINANCE')
  @RequirePermission('expenses', 'edit')
  markPaid(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenseClaimsService.markPaid(user, id);
  }
}
