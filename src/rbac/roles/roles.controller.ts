import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { extractClientIp } from '../../common/utils/client-ip.util';
import { RequirePermission } from '../decorators/require-permission.decorator';
import { Roles } from '../decorators/roles.decorator';
import { PermissionGuard } from '../guards/permission.guard';
import { RolesGuard } from '../guards/roles.guard';
import { CreateRoleDto, UpdateRoleDto } from './dto/role.dto';
import { RolesService } from './roles.service';

@ApiTags('Roles')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Roles('SUPER_ADMIN')
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @RequirePermission('settings', 'view')
  findAll(@CurrentUser('companyId') companyId: string) {
    return this.rolesService.findAll(companyId);
  }

  @Post()
  @RequirePermission('settings', 'create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateRoleDto,
    @Req() req: Request,
  ) {
    return this.rolesService.create(user.companyId, dto, user, extractClientIp(req));
  }

  @Put(':id')
  @RequirePermission('settings', 'edit')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
    @Req() req: Request,
  ) {
    return this.rolesService.update(user.companyId, id, dto, user, extractClientIp(req));
  }

  @Delete(':id')
  @RequirePermission('settings', 'delete')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.rolesService.remove(user.companyId, id, user, extractClientIp(req));
  }
}
