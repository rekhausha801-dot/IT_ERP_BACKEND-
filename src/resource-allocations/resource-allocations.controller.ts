import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ResourceAllocationsService } from './resource-allocations.service';
import {
  CreateResourceAllocationDto,
  UpdateResourceAllocationDto,
} from './dto/resource-allocation.dto';

const ALLOWED_ROLES = new Set([
  'ADMIN',
  'SUPER_ADMIN',
  'HR',
  'PROJECT_MANAGER',
]);

function assertAllowedRole(user: any) {
  const rawRole =
    user?.roleName ||
    (typeof user?.role === 'string' ? user.role : user?.role?.name || '');
  const normalized = rawRole.trim().toUpperCase().replace(/\s+/g, '_');
  if (!ALLOWED_ROLES.has(normalized)) {
    throw new ForbiddenException(
      'You do not have permission to manage resource allocations',
    );
  }
}

@Controller('resource-allocations')
@UseGuards(JwtAuthGuard)
export class ResourceAllocationsController {
  constructor(
    private readonly resourceAllocationsService: ResourceAllocationsService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: any) {
    assertAllowedRole(user);
    return this.resourceAllocationsService.findAll(
      user.companyId,
      user.id,
      user.roleName,
    );
  }

  @Get('employee-workload')
  getEmployeeWorkload(@CurrentUser() user: any) {
    assertAllowedRole(user);
    return this.resourceAllocationsService.getEmployeeWorkload(
      user.companyId,
      user.id,
      user.roleName,
    );
  }

  @Post()
  create(
    @CurrentUser() user: any,
    @Body() dto: CreateResourceAllocationDto,
  ) {
    assertAllowedRole(user);
    return this.resourceAllocationsService.create(
      user.companyId,
      dto,
      user.id,
      user.roleName,
    );
  }

  @Patch(':id')
  update(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: UpdateResourceAllocationDto,
  ) {
    assertAllowedRole(user);
    return this.resourceAllocationsService.update(
      user.companyId,
      id,
      dto,
      user.id,
      user.roleName,
    );
  }

  @Patch(':id/release')
  release(@CurrentUser() user: any, @Param('id') id: string) {
    assertAllowedRole(user);
    return this.resourceAllocationsService.release(
      user.companyId,
      id,
      user.id,
      user.roleName,
    );
  }
}
