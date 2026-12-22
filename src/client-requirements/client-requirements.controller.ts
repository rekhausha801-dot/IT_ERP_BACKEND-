import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ClientRequirementsService } from './client-requirements.service';
import {
  CreateClientRequirementDto,
  UpdateClientRequirementDto,
} from './dto/client-requirement.dto';

const ALLOWED_ROLES = new Set([
  'ADMIN',
  'SUPER_ADMIN',
  'PROJECT_MANAGER',
]);

function assertAllowedRole(user: any) {
  const rawRole =
    user?.roleName ||
    (typeof user?.role === 'string' ? user.role : user?.role?.name || '');
  const normalized = rawRole.trim().toUpperCase().replace(/\s+/g, '_');
  if (!ALLOWED_ROLES.has(normalized)) {
    throw new ForbiddenException(
      'You do not have permission to manage client requirements',
    );
  }
}

@Controller('client-requirements')
@UseGuards(JwtAuthGuard)
export class ClientRequirementsController {
  constructor(
    private readonly clientRequirementsService: ClientRequirementsService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: any, @Query('clientId') clientId?: string) {
    assertAllowedRole(user);
    return this.clientRequirementsService.findAll(user.companyId, clientId);
  }

  @Post()
  create(
    @CurrentUser() user: any,
    @Body() dto: CreateClientRequirementDto,
  ) {
    assertAllowedRole(user);
    return this.clientRequirementsService.create(user.companyId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: UpdateClientRequirementDto,
  ) {
    assertAllowedRole(user);
    return this.clientRequirementsService.update(user.companyId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    assertAllowedRole(user);
    return this.clientRequirementsService.remove(user.companyId, id);
  }
}
