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
  CreateDepartmentDto,
  CreateEmployeeDto,
  EmployeeQueryDto,
  UpdateEmployeeDto,
} from './dto/employee.dto';
import { EmployeesService } from './employees.service';

@ApiTags('Employees')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get('dashboard/summary')
  getDashboardSummary(@CurrentUser('companyId') companyId: string) {
    return this.employeesService.getDashboardSummary(companyId);
  }

  @Get('departments')
  getDepartments(@CurrentUser('companyId') companyId: string) {
    return this.employeesService.getDepartments(companyId);
  }

  @Post('departments')
  createDepartment(
    @CurrentUser('companyId') companyId: string,
    @Body() dto: CreateDepartmentDto,
  ) {
    return this.employeesService.createDepartment(companyId, dto);
  }

  @Get('designations')
  getDesignations(@CurrentUser('companyId') companyId: string) {
    return this.employeesService.getDesignations(companyId);
  }

  @Get()
  findAll(
    @CurrentUser('companyId') companyId: string,
    @Query() query: EmployeeQueryDto,
  ) {
    return this.employeesService.findAll(companyId, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.employeesService.findOne(companyId, id);
  }

  @Post()
  create(
    @CurrentUser('companyId') companyId: string,
    @Body() dto: CreateEmployeeDto,
  ) {
    return this.employeesService.create(companyId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employeesService.update(companyId, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.employeesService.remove(companyId, id);
  }

  @Patch(':id/status')
  updateStatus(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body('isActive') isActive: boolean,
  ) {
    return this.employeesService.updateStatus(companyId, id, isActive);
  }

  @Patch(':id/account-status')
  updateAccountStatus(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body('isActive') isActive: boolean,
  ) {
    return this.employeesService.updateAccountStatus(companyId, id, isActive);
  }

  @Post(':id/reset-password')
  resetPassword(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.employeesService.resetPassword(companyId, id);
  }
}
