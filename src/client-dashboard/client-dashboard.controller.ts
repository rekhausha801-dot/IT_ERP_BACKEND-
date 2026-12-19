import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ClientDashboardService } from './client-dashboard.service';

@ApiTags('Client Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('client-dashboard')
export class ClientDashboardController {
  constructor(
    private readonly clientDashboardService: ClientDashboardService,
  ) {}

  @Get('summary')
  getSummary(@CurrentUser('companyId') companyId: string) {
    return this.clientDashboardService.getSummary(companyId);
  }
}
