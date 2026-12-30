import { APP_MODULES } from '../common/constants/modules';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { diskStorage } = require('multer');
import { createReadStream, existsSync, mkdirSync } from 'fs';
import { extname, join } from 'path';
import type { Response } from 'express';

const UPLOAD_DIR = join(process.cwd(), 'uploads', 'employee-documents');
mkdirSync(UPLOAD_DIR, { recursive: true });
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ModuleGuard } from '../common/guards/module.guard';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { RolesGuard } from '../rbac/guards/roles.guard';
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
@UseGuards(JwtAuthGuard, ModuleGuard)
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get('dashboard/summary')
  getDashboardSummary(@CurrentUser('companyId') companyId: string) {
    return this.employeesService.getDashboardSummary(companyId);
  }

  @Get('my-profile')
  getMyProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.employeesService.getMyProfile(user);
  }

  @Patch('my-profile')
  updateMyProfile(@CurrentUser() user: AuthenticatedUser, @Body() body: Record<string, any>) {
    return this.employeesService.updateMyProfile(user, body);
  }

  @Get('hr-dashboard')
  getHrDashboard(
    @CurrentUser() user: AuthenticatedUser,
    @Query('period') period?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY',
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const role = String((user as any)?.roleName || (user as any)?.role || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '_');
    if (!['HR', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN', 'SUPERADMIN'].includes(role)) {
      throw new ForbiddenException('Only HR and Admin can access the HR Dashboard');
    }
    return this.employeesService.getHrDashboard(user.companyId, {
      period,
      search,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 5,
    });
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

  @Get('modules')
  getModules() {
    return APP_MODULES;
  }

  @Get('roles')
  getJobRoles() {
    return this.employeesService.getJobRoles();
  }

  @Get('teams')
  getTeams(@CurrentUser('companyId') companyId: string) {
    return this.employeesService.getTeams(companyId);
  }

  @Get('team-leaders')
  getTeamLeaders(@CurrentUser('companyId') companyId: string) {
    return this.employeesService.getTeamLeaders(companyId);
  }

  @Get('options')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR', 'HR_MANAGER', 'PROJECT_MANAGER', 'CLIENT_RELATIONSHIP_MANAGER')
  @Header('Cache-Control', 'no-store')
  getEmployeeOptions(@CurrentUser('companyId') companyId: string) {
    return this.employeesService.getEmployeeOptions(companyId);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  findAll(
    @CurrentUser('companyId') companyId: string,
    @Query() query: EmployeeQueryDto,
  ) {
    return this.employeesService.findAll(companyId, query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  findOne(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
  ) {
    return this.employeesService.findOne(companyId, id);
  }

  @Post()
  @RequireModule('EMPLOYEE_MANAGEMENT')
  create(
    @CurrentUser('companyId') companyId: string,
    @Body() dto: CreateEmployeeDto,
  ) {
    return this.employeesService.create(companyId, dto);
  }

  @Patch(':id')
  @RequireModule('EMPLOYEE_MANAGEMENT')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employeesService.update(user.companyId, id, dto, user);
  }

  @Delete(':id')
  @RequireModule('EMPLOYEE_MANAGEMENT')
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
  @Header('Cache-Control', 'no-store')
  getDocuments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.employeesService.getDocuments(user, id);
  }

  @Post(':id/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req: any, _file: any, cb: any) => {
          mkdirSync(UPLOAD_DIR, { recursive: true });
          cb(null, UPLOAD_DIR);
        },
        filename: (_req: any, file: any, cb: any) => {
          const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
          cb(null, `${uniqueSuffix}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const allowed = /\.(pdf|doc|docx|jpg|jpeg|png)$/i;
        if (!allowed.test(file.originalname)) {
          return cb(new BadRequestException('Only PDF, DOC, DOCX, JPG, JPEG, PNG files are allowed'), false);
        }
        cb(null, true);
      },
    }),
  )
  addDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: { originalname: string; filename: string } | undefined,
    @Body() body: { documentType?: string; documentName?: string; fileUrl?: string },
  ) {
    const fileUrl = file
      ? `uploads/employee-documents/${file.filename}`
      : body?.fileUrl;
    const documentName = file?.originalname || body?.documentName || 'Document';
    const documentType = body?.documentType || 'OTHER';
    return this.employeesService.addDocument(
      user,
      id,
      documentType,
      documentName,
      fileUrl || '',
    );
  }

  @Get(':id/documents/:documentId/download')
  async downloadDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Query('download') download: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const doc = await this.employeesService.getDocumentForDownload(user, id, documentId);
    const filePath = join(process.cwd(), doc.fileUrl);
    if (!existsSync(filePath)) {
      throw new NotFoundException('Document file not found on disk');
    }
    const ext = extname(doc.documentName).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
    const contentType = mimeMap[ext] || 'application/octet-stream';
    const disposition = download === '1' ? 'attachment' : 'inline';
    res.set({
      'Content-Type': contentType,
      'Content-Disposition': `${disposition}; filename="${encodeURIComponent(doc.documentName)}"`,
    });
    return new StreamableFile(createReadStream(filePath));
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
