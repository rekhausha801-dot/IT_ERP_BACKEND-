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
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import {
  UpdateEmployeeAddressDto,
  UpdateEmployeeBankDetailsDto,
  UpdateEmployeeEmergencyContactDto,
  UpdateEmployeeProfileDto,
} from './dto/employee-profile.dto';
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

  @Post(':id/resend-invitation')
  resendInvitation(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.employeesService.resendInvitation(companyId, id);
  }

  @Get(':id/profile')
  getProfile(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.employeesService.getProfile(user, id);
  }

  @Patch(':id/profile')
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeProfileDto,
  ) {
    return this.employeesService.updateProfile(user, id, dto);
  }

  @Get(':id/address')
  getAddress(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.employeesService.getAddress(user, id);
  }

  @Patch(':id/address')
  updateAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeAddressDto,
  ) {
    return this.employeesService.updateAddress(user, id, dto);
  }

  @Get(':id/bank-details')
  getBankDetails(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.employeesService.getBankDetails(user, id);
  }

  @Patch(':id/bank-details')
  updateBankDetails(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeBankDetailsDto,
  ) {
    return this.employeesService.updateBankDetails(user, id, dto);
  }

  @Get(':id/emergency-contact')
  getEmergencyContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.employeesService.getEmergencyContact(user, id);
  }

  @Patch(':id/emergency-contact')
  updateEmergencyContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeEmergencyContactDto,
  ) {
    return this.employeesService.updateEmergencyContact(user, id, dto);
  }

  @Post(':id/photo')
  uploadPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('fileUrl') fileUrl: string,
  ) {
    return this.employeesService.updatePhoto(user, id, fileUrl);
  }

  @Delete(':id/photo')
  removePhoto(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.employeesService.removePhoto(user, id);
  }

  @Get(':id/documents')
  getDocuments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.employeesService.getDocuments(user, id);
  }

  @Post(':id/documents')
  addDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { documentType: string; documentName: string; fileUrl: string },
  ) {
    return this.employeesService.addDocument(
      user,
      id,
      body.documentType,
      body.documentName,
      body.fileUrl,
    );
  }

  @Delete(':id/documents/:documentId')
  deleteDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
  ) {
    return this.employeesService.deleteDocument(user, id, documentId);
  }
}
