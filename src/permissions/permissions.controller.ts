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
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PermissionsService } from './permissions.service';

@ApiTags('Permissions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly permissionsService: PermissionsService) {}

  @Post()
  create(
    @CurrentUser() user: any,
    @Body()
    body: {
      date: string;
      fromTime: string;
      toTime: string;
      durationMinutes?: number;
      reason: string;
    },
  ) {
    return this.permissionsService.create(user, body);
  }

  @Get('my')
  getMy(@CurrentUser() user: any) {
    return this.permissionsService.getMy(user);
  }

  @Get()
  getAll(@CurrentUser() user: any, @Query('status') status?: string) {
    return this.permissionsService.getAll(user, status);
  }

  @Patch(':id/approve')
  approve(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body?: { approveNote?: string; note?: string },
  ) {
    return this.permissionsService.approve(
      user,
      id,
      body?.approveNote ?? body?.note,
    );
  }

  @Patch(':id/reject')
  reject(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: { rejectReason?: string; reason?: string },
  ) {
    return this.permissionsService.reject(
      user,
      id,
      body?.rejectReason ?? body?.reason,
    );
  }
}
