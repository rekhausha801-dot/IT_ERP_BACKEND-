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
import { AssetsService } from './assets.service';
import {
  CreateAssetAssignmentDto,
  CreateAssetMaintenanceDto,
  CreateHardwareAssetDto,
  CreateSoftwareLicenseDto,
  QueryAssetsDto,
  UpdateAssetAssignmentDto,
  UpdateAssetMaintenanceDto,
  UpdateHardwareAssetDto,
  UpdateSoftwareLicenseDto,
} from './dto/assets.dto';

@ApiTags('Assets')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('assets')
export class AssetsController {
  constructor(private readonly assetsService: AssetsService) {}

  // Employee self-service: view only assets assigned to the logged-in employee
  @Get('my-assignments')
  @Roles(
    'SUPER_ADMIN',
    'ADMIN',
    'FINANCE',
    'HR_MANAGER',
    'PROJECT_MANAGER',
    'EMPLOYEE',
    'TEAM_LEAD',
  )
  listMyAssignments(@CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.listMyAssignments(user.companyId, user.id);
  }

  // Hardware Assets
  @Get('hardware/next-code')
  @Roles('SUPER_ADMIN', 'ADMIN')
  previewNextHardwareCode(@CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.previewNextHardwareCode(user.companyId);
  }

  @Get('hardware')
  @Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  listHardware(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAssetsDto,
  ) {
    return this.assetsService.listHardware(user.companyId, query);
  }

  @Post('hardware')
  @Roles('SUPER_ADMIN', 'ADMIN')
  createHardware(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateHardwareAssetDto,
  ) {
    return this.assetsService.createHardware(user.companyId, dto);
  }

  @Patch('hardware/:id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  updateHardware(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateHardwareAssetDto,
  ) {
    return this.assetsService.updateHardware(user.companyId, id, dto);
  }

  @Patch('hardware/:id/retire')
  @Roles('SUPER_ADMIN', 'ADMIN')
  retireHardware(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.assetsService.retireHardware(user.companyId, id);
  }

  // Software Licenses
  @Get('software')
  @Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  listSoftware(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAssetsDto,
  ) {
    return this.assetsService.listSoftware(user.companyId, query);
  }

  @Get('software/:id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  findOneSoftware(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.assetsService.findOneSoftware(user.companyId, id);
  }

  @Post('software')
  @Roles('SUPER_ADMIN', 'ADMIN')
  createSoftware(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSoftwareLicenseDto,
  ) {
    return this.assetsService.createSoftware(user.companyId, dto);
  }

  @Patch('software/:id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  updateSoftware(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateSoftwareLicenseDto,
  ) {
    return this.assetsService.updateSoftware(user.companyId, id, dto);
  }

  @Patch('software/:id/retire')
  @Roles('SUPER_ADMIN', 'ADMIN')
  retireSoftware(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.assetsService.retireSoftware(user.companyId, id);
  }

  // Asset Assignments
  @Get('assignments')
  @Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  listAssignments(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAssetsDto,
  ) {
    return this.assetsService.listAssignments(user.companyId, query);
  }

  @Post('assignments')
  @Roles('SUPER_ADMIN', 'ADMIN')
  createAssignment(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAssetAssignmentDto,
  ) {
    return this.assetsService.createAssignment(
      user.companyId,
      user.email || 'Admin',
      dto,
    );
  }

  @Patch('assignments/:id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  updateAssignment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateAssetAssignmentDto,
  ) {
    return this.assetsService.updateAssignment(user.companyId, id, dto);
  }

  // Asset Maintenance
  @Get('maintenance')
  @Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  listMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAssetsDto,
  ) {
    return this.assetsService.listMaintenance(user.companyId, query);
  }

  @Post('maintenance')
  @Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  createMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAssetMaintenanceDto,
  ) {
    return this.assetsService.createMaintenance(user.companyId, dto);
  }

  @Patch('maintenance/:id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  updateMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateAssetMaintenanceDto,
  ) {
    return this.assetsService.updateMaintenance(user.companyId, id, dto);
  }
}
