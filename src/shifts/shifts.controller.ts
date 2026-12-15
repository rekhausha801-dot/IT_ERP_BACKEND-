import {
  Body,
  Controller,
  Delete,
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
import {
  AssignEmployeeShiftDto,
  CreateShiftDto,
  UpdateShiftDto,
} from './dto/shift.dto';
import { ShiftsService } from './shifts.service';

@ApiTags('Shifts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class ShiftsController {
  constructor(private readonly shiftsService: ShiftsService) {}

  @Post('shifts')
  createShift(
    @CurrentUser('companyId') companyId: string,
    @Body() dto: CreateShiftDto,
  ) {
    return this.shiftsService.createShift(companyId, dto);
  }

  @Get('shifts')
  findAllShifts(@CurrentUser('companyId') companyId: string) {
    return this.shiftsService.findAllShifts(companyId);
  }

  @Get('shifts/:id')
  findOneShift(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.shiftsService.findOneShift(companyId, id);
  }

  @Patch('shifts/:id')
  updateShift(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body() dto: UpdateShiftDto,
  ) {
    return this.shiftsService.updateShift(companyId, id, dto);
  }

  @Delete('shifts/:id')
  deleteShift(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.shiftsService.deleteShift(companyId, id);
  }

  @Post('employee-shifts')
  assignShift(
    @CurrentUser('companyId') companyId: string,
    @Body() dto: AssignEmployeeShiftDto,
  ) {
    return this.shiftsService.assignShift(companyId, dto);
  }

  @Get('employee-shifts')
  findAllEmployeeShifts(
    @CurrentUser('companyId') companyId: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.shiftsService.findAllEmployeeShifts(companyId, employeeId);
  }

  @Patch('employee-shifts/:id')
  updateEmployeeShift(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body() dto: Partial<AssignEmployeeShiftDto>,
  ) {
    return this.shiftsService.updateEmployeeShift(companyId, id, dto);
  }
}
