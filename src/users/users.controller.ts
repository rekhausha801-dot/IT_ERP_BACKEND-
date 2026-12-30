import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { extractClientIp } from '../common/utils/client-ip.util';
import { RequirePermission } from '../rbac/decorators/require-permission.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { PermissionGuard } from '../rbac/guards/permission.guard';
import { RolesGuard } from '../rbac/guards/roles.guard';
import {
  AssignUserRoleDto,
  CreateUserDto,
  UpdateUserDto,
  UpdateUserStatusDto,
} from './dto/user.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @RequirePermission('settings', 'view')
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.findAll(user.companyId);
  }

  @Get('stats')
  @RequirePermission('settings', 'view')
  getStats(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.getStats(user.companyId);
  }

  @Post()
  @RequirePermission('settings', 'create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateUserDto,
    @Req() req: Request,
  ) {
    return this.usersService.create(user.companyId, user, dto, extractClientIp(req));
  }

  @Put(':id')
  @RequirePermission('settings', 'edit')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @Req() req: Request,
  ) {
    return this.usersService.update(user.companyId, user, id, dto, extractClientIp(req));
  }

  @Patch(':id/status')
  @RequirePermission('settings', 'edit')
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
    @Req() req: Request,
  ) {
    return this.usersService.updateStatus(user.companyId, user, id, dto.status, extractClientIp(req));
  }

  @Patch(':id/role')
  @RequirePermission('settings', 'edit')
  assignRole(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AssignUserRoleDto,
    @Req() req: Request,
  ) {
    return this.usersService.assignRole(user.companyId, user, id, dto.roleId, extractClientIp(req));
  }

  @Patch(':id/reset-password')
  @RequirePermission('settings', 'edit')
  resetPassword(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.usersService.resetPassword(user.companyId, user, id, extractClientIp(req));
  }
}
