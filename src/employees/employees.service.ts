import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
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

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {}

  async getDashboardSummary(companyId: string) {
    const [totalEmployees, activeEmployees, departmentsCount] =
      await Promise.all([
        this.prisma.employee.count({ where: { companyId } }),
        this.prisma.employee.count({ where: { companyId, isActive: true } }),
        this.prisma.department.count({ where: { companyId } }),
      ]);

    return {
      totalEmployees,
      activeEmployees,
      inactiveEmployees: totalEmployees - activeEmployees,
      departmentsCount,
    };
  }

  async findAll(companyId: string, query: EmployeeQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.EmployeeWhereInput = {
      companyId,
      ...(query.status
        ? { isActive: query.status.toLowerCase() === 'active' }
        : {}),
      ...(query.department
        ? { department: { name: { equals: query.department, mode: 'insensitive' } } }
        : {}),
      ...(query.branch
        ? { branch: { name: { equals: query.branch, mode: 'insensitive' } } }
        : {}),
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { employeeCode: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, totalRecords] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        skip,
        take: limit,
        include: {
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.employee.count({ where }),
    ]);

    return {
      items,
      meta: {
        totalRecords,
        page,
        limit,
        totalPages: Math.ceil(totalRecords / limit),
      },
    };
  }

  async findOne(companyId: string, id: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId },
      include: {
        department: true,
        designation: true,
        branch: true,
        user: { select: { id: true, loginId: true, isActive: true, roleId: true } },
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    return employee;
  }

  async create(companyId: string, dto: CreateEmployeeDto) {
    const existingEmail = await this.prisma.employee.findFirst({
      where: { companyId, email: dto.email },
    });
    if (existingEmail) {
      throw new ConflictException('Employee with this email already exists');
    }

    const manualCode = dto.employeeCode?.trim() || '';
    let baseNextNum = 1;
    if (!manualCode) {
      const existingCodes = await this.prisma.employee.findMany({
        where: { companyId },
        select: { employeeCode: true },
      });
      const maxNum = existingCodes.reduce((max, row) => {
        const m = String(row.employeeCode || '').match(/(\d+)$/);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);
      baseNextNum = maxNum + 1;
    }

    const existingUserEmail = await this.prisma.user.findFirst({
      where: { email: dto.email },
      select: { id: true },
    });
    if (existingUserEmail) {
      throw new ConflictException('A user with this email already exists');
    }
    const placeholderPasswordHash = await bcrypt.hash(
      randomBytes(24).toString('hex'),
      10,
    );

    let defaultRole = await this.prisma.role.findFirst({
      where: {
        OR: [{ companyId }, { companyId: null }],
        name: { equals: 'Employee', mode: 'insensitive' },
      },
    });

    if (!defaultRole) {
      defaultRole = await this.prisma.role.create({
        data: { companyId, name: 'Employee', description: 'Default Employee Role' },
      });
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    let employee: any;
    let company: any;
    let employeeCode = manualCode || `EMP-${String(baseNextNum).padStart(3, '0')}`;
    let uniqueLoginId = employeeCode;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (!manualCode) {
        employeeCode = `EMP-${String(baseNextNum + attempt).padStart(3, '0')}`;
      }
      uniqueLoginId =
        attempt === 0
          ? `${employeeCode}-${randomBytes(2).toString('hex')}`
          : `${employeeCode}-${randomBytes(3).toString('hex')}`;
      try {
        const txRes = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          companyId,
          roleId: defaultRole.id,
          loginId: uniqueLoginId,
          email: dto.email,
          passwordHash: placeholderPasswordHash,
          firstName: dto.firstName,
          lastName: dto.lastName,
          phone: dto.phone,
        },
      });

      await tx.passwordSetupToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });

      const createdEmployee = await tx.employee.create({
        data: {
          companyId,
          userId: user.id,
          employeeCode,
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email,
          phone: dto.phone,
          city: dto.city,
          departmentId: dto.departmentId,
          designationId: dto.designationId,
          branchId: dto.branchId,
          teamAssignment: dto.teamAssignment,
          joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : null,
          employmentType: dto.employmentType ?? 'FULL_TIME',
          basicSalary: dto.basicSalary,
        },
        include: {
          department: true,
          designation: true,
          branch: true,
        },
      });

      const comp = await tx.company.findUnique({ where: { id: companyId } });
      return { employee: createdEmployee, company: comp };
      });
        employee = txRes.employee;
        company = txRes.company;
        break;
      } catch (err: any) {
        if (err?.code === 'P2002') {
          const target = Array.isArray(err?.meta?.target)
            ? err.meta.target.join(',')
            : String(err?.meta?.target || '');
          if (target.includes('loginId') && attempt < 4) {
            continue;
          }
          if (target.includes('email')) {
            throw new ConflictException('Employee with this email already exists');
          }
          if (target.includes('employeeCode')) {
            if (!manualCode && attempt < 4) {
              continue;
            }
            throw new ConflictException('Employee with this employeeCode already exists');
          }
          throw new ConflictException('Duplicate employee or user record');
        }
        if (err?.code === 'P2003') {
          throw new BadRequestException('Invalid department, designation, or branch reference');
        }
        throw err;
      }
    }

    const frontendUrl =
      this.configService.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const mailResult = await this.mailService.sendEmployeeWelcomeEmail({
      to: dto.email,
      employeeName: `${dto.firstName} ${dto.lastName}`.trim(),
      employeeCode,
      companyName: company?.name ?? 'ABC Company',
      setupLink: `${frontendUrl}/set-password?token=${rawToken}`,
      loginUrl: `${frontendUrl}/login`,
    });

    return {
      ...employee,
      credentials: {
        loginId: uniqueLoginId,
        emailSent: mailResult.sent,
        emailError: mailResult.error,
      },
    };
  }

  async resendInvitation(companyId: string, id: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId },
      include: { company: true },
    });
    if (!employee || !employee.userId) {
      throw new NotFoundException('Employee user account not found');
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await this.prisma.passwordSetupToken.create({
      data: {
        userId: employee.userId,
        tokenHash,
        expiresAt,
      },
    });

    const frontendUrl =
      this.configService.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const mailResult = await this.mailService.sendEmployeeWelcomeEmail({
      to: employee.email,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      employeeCode: employee.employeeCode,
      companyName: employee.company?.name ?? 'ABC Company',
      setupLink: `${frontendUrl}/set-password?token=${rawToken}`,
      loginUrl: `${frontendUrl}/login`,
    });

    return {
      emailSent: mailResult.sent,
      emailError: mailResult.error,
    };
  }

  async update(companyId: string, id: string, dto: UpdateEmployeeDto) {
    const existing = await this.prisma.employee.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Employee not found');
    }

    return this.prisma.employee.update({
      where: { id },
      data: {
        ...(dto.firstName !== undefined ? { firstName: dto.firstName } : {}),
        ...(dto.lastName !== undefined ? { lastName: dto.lastName } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
        ...(dto.designationId !== undefined ? { designationId: dto.designationId } : {}),
        ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
        ...(dto.joiningDate !== undefined
          ? { joiningDate: new Date(dto.joiningDate) }
          : {}),
        ...(dto.employmentType !== undefined
          ? { employmentType: dto.employmentType }
          : {}),
        ...(dto.basicSalary !== undefined ? { basicSalary: dto.basicSalary } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      include: { department: true, designation: true, branch: true },
    });
  }

  async remove(companyId: string, id: string) {
    const existing = await this.prisma.employee.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Employee not found');
    }
    await this.prisma.employee.update({
      where: { id },
      data: { isActive: false },
    });
    return { message: 'Employee deactivated successfully' };
  }

  async updateStatus(companyId: string, id: string, isActive: boolean) {
    const existing = await this.prisma.employee.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Employee not found');
    }
    return this.prisma.employee.update({
      where: { id },
      data: { isActive },
    });
  }

  async updateAccountStatus(companyId: string, id: string, isActive: boolean) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId },
    });
    if (!employee || !employee.userId) {
      throw new NotFoundException('Employee user account not found');
    }
    return this.prisma.user.update({
      where: { id: employee.userId },
      data: { isActive },
      select: { id: true, isActive: true },
    });
  }

  async resetPassword(companyId: string, id: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId },
    });
    if (!employee || !employee.userId) {
      throw new NotFoundException('Employee user account not found');
    }
    const tempPassword = randomBytes(6).toString('hex');
    const passwordHash = await bcrypt.hash(tempPassword, 10);
    await this.prisma.user.update({
      where: { id: employee.userId },
      data: { passwordHash },
    });
    return { message: 'Password reset successfully' };
  }

  async getDepartments(companyId: string) {
    return this.prisma.department.findMany({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async createDepartment(companyId: string, dto: CreateDepartmentDto) {
    return this.prisma.department.create({
      data: { companyId, name: dto.name, description: dto.description },
    });
  }

  async getDesignations(companyId: string) {
    return this.prisma.designation.findMany({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  private assertProfileAccess(user: AuthenticatedUser, employeeId: string) {
    const role = user.roleName.toLowerCase();
    const isHrOrAdmin =
      role === 'super admin' ||
      role === 'superadmin' ||
      role === 'admin' ||
      role === 'company_admin' ||
      role === 'hr manager' ||
      role === 'hr';

    if (!isHrOrAdmin && user.employeeId !== employeeId) {
      throw new ForbiddenException('You can only access your own employee profile');
    }
  }

  private encryptBankAccount(accountNumber: string): string {
    const secret =
      this.configService.get<string>('jwt.secret') ?? 'default-erp-secret';
    const key = createHash('sha256').update(secret).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(accountNumber, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  private maskAccountNumber(encrypted: string): string {
    const parts = encrypted.split(':');
    const tail = parts[2]?.slice(-4) ?? 'XXXX';
    return `****${tail}`;
  }

  async getProfile(user: AuthenticatedUser, id: string) {
    this.assertProfileAccess(user, id);
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        company: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        reportingManager: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        address: true,
        documents: { orderBy: { uploadedAt: 'desc' } },
        bankDetails: true,
        emergencyContact: true,
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const maskedBank = employee.bankDetails
      ? {
          id: employee.bankDetails.id,
          accountHolderName: employee.bankDetails.accountHolderName,
          bankName: employee.bankDetails.bankName,
          accountNumberMasked: this.maskAccountNumber(
            employee.bankDetails.accountNumberEncrypted,
          ),
          ifscCode: employee.bankDetails.ifscCode,
          branchName: employee.bankDetails.branchName,
        }
      : null;

    return { ...employee, bankDetails: maskedBank };
  }

  async updateProfile(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateEmployeeProfileDto,
  ) {
    this.assertProfileAccess(user, id);
    const existing = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!existing) throw new NotFoundException('Employee not found');

    return this.prisma.employee.update({
      where: { id },
      data: {
        ...(dto.firstName !== undefined ? { firstName: dto.firstName } : {}),
        ...(dto.lastName !== undefined ? { lastName: dto.lastName } : {}),
        ...(dto.personalEmail !== undefined ? { personalEmail: dto.personalEmail } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.alternatePhone !== undefined ? { alternatePhone: dto.alternatePhone } : {}),
        ...(dto.dateOfBirth !== undefined
          ? { dateOfBirth: new Date(`${dto.dateOfBirth}T00:00:00.000Z`) }
          : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
        ...(dto.bloodGroup !== undefined ? { bloodGroup: dto.bloodGroup } : {}),
        ...(dto.maritalStatus !== undefined ? { maritalStatus: dto.maritalStatus } : {}),
        ...(dto.nationality !== undefined ? { nationality: dto.nationality } : {}),
        ...(dto.workLocation !== undefined ? { workLocation: dto.workLocation } : {}),
        ...(dto.teamAssignment !== undefined ? { teamAssignment: dto.teamAssignment } : {}),
      },
    });
  }

  async getAddress(user: AuthenticatedUser, id: string) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
      include: { address: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    return emp.address;
  }

  async updateAddress(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateEmployeeAddressDto,
  ) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    return this.prisma.employeeAddress.upsert({
      where: { employeeId: id },
      update: { ...dto },
      create: { employeeId: id, ...dto },
    });
  }

  async getBankDetails(user: AuthenticatedUser, id: string) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
      include: { bankDetails: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    if (!emp.bankDetails) return null;
    return {
      id: emp.bankDetails.id,
      accountHolderName: emp.bankDetails.accountHolderName,
      bankName: emp.bankDetails.bankName,
      accountNumberMasked: this.maskAccountNumber(
        emp.bankDetails.accountNumberEncrypted,
      ),
      ifscCode: emp.bankDetails.ifscCode,
      branchName: emp.bankDetails.branchName,
    };
  }

  async updateBankDetails(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateEmployeeBankDetailsDto,
  ) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const accountNumberEncrypted = this.encryptBankAccount(dto.accountNumber);
    const saved = await this.prisma.employeeBankDetails.upsert({
      where: { employeeId: id },
      update: {
        accountHolderName: dto.accountHolderName,
        bankName: dto.bankName,
        accountNumberEncrypted,
        ifscCode: dto.ifscCode,
        branchName: dto.branchName,
      },
      create: {
        employeeId: id,
        accountHolderName: dto.accountHolderName,
        bankName: dto.bankName,
        accountNumberEncrypted,
        ifscCode: dto.ifscCode,
        branchName: dto.branchName,
      },
    });

    return {
      id: saved.id,
      accountHolderName: saved.accountHolderName,
      bankName: saved.bankName,
      accountNumberMasked: this.maskAccountNumber(saved.accountNumberEncrypted),
      ifscCode: saved.ifscCode,
      branchName: saved.branchName,
    };
  }

  async getEmergencyContact(user: AuthenticatedUser, id: string) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
      include: { emergencyContact: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    return emp.emergencyContact;
  }

  async updateEmergencyContact(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateEmployeeEmergencyContactDto,
  ) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    return this.prisma.employeeEmergencyContact.upsert({
      where: { employeeId: id },
      update: { ...dto },
      create: { employeeId: id, ...dto },
    });
  }

  async updatePhoto(user: AuthenticatedUser, id: string, fileUrl: string) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    return this.prisma.employee.update({
      where: { id },
      data: { profilePhoto: fileUrl },
      select: { id: true, profilePhoto: true },
    });
  }

  async removePhoto(user: AuthenticatedUser, id: string) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    return this.prisma.employee.update({
      where: { id },
      data: { profilePhoto: null },
      select: { id: true, profilePhoto: true },
    });
  }

  async getDocuments(user: AuthenticatedUser, id: string) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    return this.prisma.employeeDocument.findMany({
      where: { employeeId: id },
      orderBy: { uploadedAt: 'desc' },
    });
  }

  async addDocument(
    user: AuthenticatedUser,
    id: string,
    documentType: string,
    documentName: string,
    fileUrl: string,
  ) {
    this.assertProfileAccess(user, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    if (!documentType || !fileUrl) {
      throw new BadRequestException('documentType and fileUrl are required');
    }

    return this.prisma.employeeDocument.create({
      data: { employeeId: id, documentType, documentName, fileUrl },
    });
  }

  async deleteDocument(
    user: AuthenticatedUser,
    id: string,
    documentId: string,
  ) {
    this.assertProfileAccess(user, id);
    const doc = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId: id, employee: { companyId: user.companyId } },
    });
    if (!doc) throw new NotFoundException('Document not found');

    await this.prisma.employeeDocument.delete({ where: { id: documentId } });
    return { message: 'Document deleted successfully' };
  }
}
