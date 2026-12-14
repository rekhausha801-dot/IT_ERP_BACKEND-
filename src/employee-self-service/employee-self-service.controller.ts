import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApplyLeaveDto } from './dto/employee-self-service.dto';
import { EmployeeSelfServiceService } from './employee-self-service.service';

@ApiTags('Employee Self-Service')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('employee')
export class EmployeeSelfServiceController {
  constructor(
    private readonly employeeSelfService: EmployeeSelfServiceService,
  ) {}

  @Get('leaves')
  getLeaves(@CurrentUser('employeeId') employeeId: string | null | undefined) {
    return this.employeeSelfService.getLeaves(employeeId);
  }

  @Post('leaves/apply')
  applyLeave(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @Body() dto: ApplyLeaveDto,
  ) {
    return this.employeeSelfService.applyLeave(companyId, employeeId, dto);
  }

  @Post('leaves/:id/cancel')
  cancelLeave(
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @Param('id') id: string,
  ) {
    return this.employeeSelfService.cancelLeave(employeeId, id);
  }

  @Get('salary-finance')
  getSalaryFinance(
    @CurrentUser('employeeId') employeeId: string | null | undefined,
  ) {
    return this.employeeSelfService.getSalaryFinance(employeeId);
  }
}
