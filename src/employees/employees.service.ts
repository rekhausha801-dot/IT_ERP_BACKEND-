import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { MailService } from '../mail/mail.service';
import {
  validateAccountNumber,
  validateBankNameMatchesIfsc,
  validateIfscCode,
} from '../payroll/payroll-validation.util';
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

export const MAX_TEAM_SIZE = 15;

export const JOB_ROLE_GROUPS = [
  {
    label: 'Leadership',
    options: ['Team Leader', 'Tech Lead', 'Project Manager', 'Engineering Manager', 'Scrum Master', 'Product Owner'].map((v) => ({ value: v, label: v })),
  },
  {
    label: 'Development',
    options: ['Senior Developer', 'Junior Developer', 'Frontend Developer', 'Backend Developer', 'Full Stack Developer', 'Mobile App Developer', 'Software Architect'].map((v) => ({ value: v, label: v })),
  },
  {
    label: 'Design',
    options: ['UI/UX Designer', 'Graphic Designer'].map((v) => ({ value: v, label: v })),
  },
  {
    label: 'Testing',
    options: ['QA Engineer', 'QA Tester', 'Automation Tester'].map((v) => ({ value: v, label: v })),
  },
  {
    label: 'Infrastructure',
    options: ['DevOps Engineer', 'Cloud Engineer', 'System Administrator', 'Database Administrator', 'Cyber Security Analyst'].map((v) => ({ value: v, label: v })),
  },
  {
    label: 'Data & AI',
    options: ['Data Analyst', 'Data Engineer', 'Data Scientist', 'AI/ML Engineer'].map((v) => ({ value: v, label: v })),
  },
  {
    label: 'Business',
    options: ['Business Analyst', 'HR Executive', 'Recruiter', 'Accountant', 'Sales Executive', 'Marketing Executive', 'Customer Support Executive'].map((v) => ({ value: v, label: v })),
  },
  {
    label: 'Trainee',
    options: ['Intern', 'Trainee'].map((v) => ({ value: v, label: v })),
  },
];

export const JOB_ROLES: string[] = JOB_ROLE_GROUPS.flatMap((g) => g.options.map((o) => o.value));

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

  private readonly fullInclude = {
    department: true,
    designation: true,
    branch: true,
    address: true,
    emergencyContact: true,
    bankDetails: true,
    documents: true,
    _count: { select: { documents: true } },
    user: {
      select: {
        id: true,
        loginId: true,
        isActive: true,
        roleId: true,
        role: true,
      },
    },
  } satisfies Prisma.EmployeeInclude;

  private maskEmployeeBankDetails<T extends { bankDetails?: { accountNumberEncrypted?: string | null } | null }>(
    employee: T,
  ): T {
    if (employee?.bankDetails?.accountNumberEncrypted) {
      employee.bankDetails.accountNumberEncrypted = this.maskAccountNumber(
        employee.bankDetails.accountNumberEncrypted,
      );
    }
    return employee;
  }

  async findAll(companyId: string, query: EmployeeQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const roleFilter = query.role?.trim();
    const roleVariants = roleFilter
      ? Array.from(
          new Set([
            roleFilter,
            roleFilter.replace(/_/g, ' '),
            roleFilter.replace(/\s+/g, '_'),
          ]),
        )
      : [];

    const where: Prisma.EmployeeWhereInput = {
      companyId,
      ...(query.status
        ? { isActive: query.status.toLowerCase() === 'active' }
        : {}),
      ...(roleVariants.length > 0
        ? {
            user: {
              isActive: true,
              OR: roleVariants.map((roleName) => ({
                role: { name: { equals: roleName, mode: 'insensitive' } },
              })),
            },
          }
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
        include: this.fullInclude,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.employee.count({ where }),
    ]);

    return {
      items: items.map((item) => this.maskEmployeeBankDetails(item)),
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
      include: this.fullInclude,
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    return this.maskEmployeeBankDetails(employee);
  }

  async create(companyId: string, dto: CreateEmployeeDto) {
    const existingEmail = await this.prisma.employee.findFirst({
      where: {
        companyId,
        OR: [
          { email: dto.email },
          ...(dto.phone ? [{ phone: dto.phone }] : []),
        ],
      },
    });
    if (existingEmail) {
      throw new ConflictException(
        existingEmail.email === dto.email
          ? 'Employee with this email already exists'
          : 'Employee with this phone number already exists',
      );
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
    const passwordToHash = dto.password?.trim()
      ? dto.password.trim()
      : randomBytes(24).toString('hex');
    const placeholderPasswordHash = await bcrypt.hash(passwordToHash, 10);

    const requestedRoleName = String((dto as any).systemRole || 'Employee').trim();
    const roleVariants = Array.from(
      new Set([
        requestedRoleName,
        requestedRoleName.replace(/_/g, ' '),
        requestedRoleName.replace(/\s+/g, '_'),
      ]),
    );
    let defaultRole = await this.prisma.role.findFirst({
      where: {
        OR: [{ companyId }, { companyId: null }],
        AND: [
          {
            OR: roleVariants.map((rv) => ({
              name: { equals: rv, mode: 'insensitive' },
            })),
          },
        ],
      },
    });

    if (!defaultRole) {
      throw new BadRequestException(
        `System role "${requestedRoleName}" does not exist for this company`,
      );
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    let resolvedDeptId = dto.departmentId || null;
    if (!resolvedDeptId && (dto as any).department) {
      const deptName = String((dto as any).department).trim();
      const dept = await this.prisma.department.upsert({
        where: { companyId_name: { companyId, name: deptName } },
        update: {},
        create: { companyId, name: deptName },
        select: { id: true },
      });
      resolvedDeptId = dept.id;
    }

    let resolvedDesigId = dto.designationId || null;
    if (!resolvedDesigId && (dto as any).designation) {
      const desigName = String((dto as any).designation).trim();
      const desig = await this.prisma.designation.upsert({
        where: { companyId_name: { companyId, name: desigName } },
        update: {},
        create: { companyId, name: desigName },
        select: { id: true },
      });
      resolvedDesigId = desig.id;
    }

    const totalExpStr = String((dto as any).totalExperience || '');
    const expYearsMatch = totalExpStr.match(/(\d+)\s*(?:y|yr|year|years)?/i);
    const expMonthsMatch = totalExpStr.match(/(\d+)\s*(?:m|mo|month|months)/i);
    const parsedExpYears =
      (dto as any).expYears !== undefined
        ? Number((dto as any).expYears)
        : expYearsMatch
        ? Number(expYearsMatch[1])
        : null;
    const parsedExpMonths =
      (dto as any).expMonths !== undefined
        ? Number((dto as any).expMonths)
        : expMonthsMatch
        ? Number(expMonthsMatch[1])
        : null;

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
          isActive:
            String((dto as any).accountStatus || 'ACTIVE').toUpperCase() !== 'INACTIVE',
        },
      });

      await tx.passwordSetupToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });

      const resolvedTeam = dto.teamId
        ? await (tx as any).team.findFirst({ where: { id: dto.teamId, companyId }, select: { id: true, name: true } })
        : null;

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
          departmentId: resolvedDeptId,
          designationId: resolvedDesigId,
          branchId: dto.branchId,
          teamId: resolvedTeam?.id ?? null,
          jobRole: dto.jobRole || null,
          teamAssignment: resolvedTeam?.name ?? dto.teamAssignment ?? null,
          joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : null,
          dateOfBirth: (dto as any).dob ? new Date((dto as any).dob) : null,
          gender: (dto as any).gender || null,
          personalEmail: (dto as any).personalEmail || null,
          employmentType: dto.employmentType ?? 'FULL_TIME',
          basicSalary: dto.basicSalary,
          workMode: (dto as any).workMode || null,
          jobLevel: (dto as any).jobLevel || null,
          previousCompany: (dto as any).previousCompany || null,
          previousDesignation: (dto as any).previousDesignation || null,
          probationStartDate: (dto as any).probationStartDate ? new Date((dto as any).probationStartDate) : null,
          probationEndDate: (dto as any).probationEndDate ? new Date((dto as any).probationEndDate) : null,
          confirmationDate: (dto as any).confirmationDate ? new Date((dto as any).confirmationDate) : null,
          noticePeriodDays: (dto as any).noticePeriod !== undefined ? Number((dto as any).noticePeriod) : null,
          technicalRole: (dto as any).technicalRole || null,
          technicalSkills: Array.isArray((dto as any).primarySkills) ? (dto as any).primarySkills : [],
          totalExperienceYears: parsedExpYears,
          totalExperienceMonths: parsedExpMonths ?? 0,
          assignedProject: (dto as any).assignedProject || null,
          projectRole: (dto as any).projectRole || null,
          annualCtc: (dto as any).annualCtc !== undefined ? Number((dto as any).annualCtc) : null,
          hra: (dto as any).hra !== undefined ? Number((dto as any).hra) : null,
          paymentMode: (dto as any).paymentMode || null,
          ...((dto as any).currentAddress || (dto as any).permanentAddress
            ? {
                address: {
                  create: {
                    currentAddress: (dto as any).currentAddress || null,
                    permanentAddress: (dto as any).permanentAddress || null,
                  },
                },
              }
            : {}),
          ...((dto as any).emergencyContactName || (dto as any).emergencyContact
            ? {
                emergencyContact: {
                  create: {
                    contactName: (dto as any).emergencyContactName || 'Emergency Contact',
                    relationship: (dto as any).emergencyContactRelation || 'Family',
                    mobileNumber: (dto as any).emergencyContact || '',
                  },
                },
              }
            : {}),
          ...((dto as any).bankName || (dto as any).accountNumber || (dto as any).ifscCode
            ? (() => {
                const rawAcct = String((dto as any).accountNumber || '').trim();
                const validatedAcct = rawAcct ? validateAccountNumber(rawAcct) : '';
                const rawIfsc = String((dto as any).ifscCode || '').trim();
                const validatedIfsc = rawIfsc ? validateIfscCode(rawIfsc) : '';
                if ((dto as any).bankName && validatedIfsc) {
                  validateBankNameMatchesIfsc(String((dto as any).bankName), validatedIfsc);
                }
                return {
                  bankDetails: {
                    create: {
                      accountHolderName: (dto as any).accountHolderName || `${dto.firstName} ${dto.lastName || ''}`.trim(),
                      bankName: (dto as any).bankName || '',
                      accountNumberEncrypted: validatedAcct ? this.encryptBankAccount(validatedAcct) : '',
                      ifscCode: validatedIfsc,
                    },
                  },
                };
              })()
            : {}),
        },
        include: this.fullInclude,
      });

      const comp = await tx.company.findUnique({ where: { id: companyId } });
      return { employee: createdEmployee, company: comp };
      }, { timeout: 20000, maxWait: 10000 });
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
          if (target.includes('phone')) {
            throw new ConflictException('Employee with this phone number already exists');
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

    const frontendUrl = this.getFrontendUrl();
    void this.mailService
      .sendEmployeeWelcomeEmail({
        to: dto.email,
        employeeName: `${dto.firstName} ${dto.lastName}`.trim(),
        employeeCode,
        companyName: company?.name ?? 'ABC Company',
        setupLink: `${frontendUrl}/set-password?token=${rawToken}`,
        loginUrl: `${frontendUrl}/login`,
      })
      .catch((err) => {
        console.error('Welcome email failed:', err);
      });

    const {
      alternatePhone: _alternatePhone,
      bloodGroup: _bloodGroup,
      branch: _branch,
      branchId: _branchId,
      city: _city,
      nationality: _nationality,
      maritalStatus: _maritalStatus,
      profilePhoto: _profilePhoto,
      reportingManagerId: _reportingManagerId,
      ...cleanEmployee
    } = employee;

    const maskedBankDetails = cleanEmployee.bankDetails
      ? {
          ...cleanEmployee.bankDetails,
          accountNumberEncrypted: this.maskAccountNumber(String((dto as any).accountNumber || '')),
        }
      : cleanEmployee.bankDetails;

    return {
      ...cleanEmployee,
      bankDetails: maskedBankDetails,
      credentials: {
        loginId: uniqueLoginId,
        emailSent: 'queued',
        emailError: null,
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

    const frontendUrl = this.getFrontendUrl();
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

    const updated = await this.prisma.employee.update({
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
        ...(dto.teamAssignment !== undefined ? { teamAssignment: dto.teamAssignment } : {}),        ...(dto.jobRole !== undefined ? { jobRole: dto.jobRole || null } : {}),
        ...(dto.teamId ? { teamId: dto.teamId, teamAssignment: (await (this.prisma as any).team.findFirstOrThrow({ where: { id: dto.teamId, companyId } })).name } : {}),
        ...(dto.workMode !== undefined ? { workMode: dto.workMode } : {}),
        ...(dto.jobLevel !== undefined ? { jobLevel: dto.jobLevel } : {}),
        ...(dto.previousCompany !== undefined ? { previousCompany: dto.previousCompany } : {}),
        ...(dto.previousDesignation !== undefined ? { previousDesignation: dto.previousDesignation } : {}),
        ...(dto.technicalRole !== undefined ? { technicalRole: dto.technicalRole } : {}),
        ...(dto.assignedProject !== undefined ? { assignedProject: dto.assignedProject } : {}),
        ...(dto.projectRole !== undefined ? { projectRole: dto.projectRole } : {}),
        ...(dto.annualCtc !== undefined ? { annualCtc: dto.annualCtc } : {}),
        ...(dto.hra !== undefined ? { hra: dto.hra } : {}),
        ...(dto.paymentMode !== undefined ? { paymentMode: dto.paymentMode } : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
        ...(dto.personalEmail !== undefined ? { personalEmail: dto.personalEmail } : {}),
        ...((dto as any).dob !== undefined || (dto as any).dateOfBirth !== undefined
          ? {
              dateOfBirth: ((dto as any).dob || (dto as any).dateOfBirth)
                ? new Date((dto as any).dob || (dto as any).dateOfBirth)
                : null,
            }
          : {}),
        ...((dto as any).probationStartDate !== undefined
          ? {
              probationStartDate: (dto as any).probationStartDate
                ? new Date((dto as any).probationStartDate)
                : null,
            }
          : {}),
        ...((dto as any).probationEndDate !== undefined
          ? {
              probationEndDate: (dto as any).probationEndDate
                ? new Date((dto as any).probationEndDate)
                : null,
            }
          : {}),
        ...((dto as any).confirmationDate !== undefined
          ? {
              confirmationDate: (dto as any).confirmationDate
                ? new Date((dto as any).confirmationDate)
                : null,
            }
          : {}),
        ...((dto as any).noticePeriod !== undefined || (dto as any).noticePeriodDays !== undefined
          ? {
              noticePeriodDays: Number(
                (dto as any).noticePeriod ?? (dto as any).noticePeriodDays ?? 0,
              ),
            }
          : {}),
        ...((dto as any).primarySkills !== undefined || (dto as any).technicalSkills !== undefined
          ? {
              technicalSkills: Array.isArray((dto as any).primarySkills ?? (dto as any).technicalSkills)
                ? ((dto as any).primarySkills ?? (dto as any).technicalSkills)
                : String((dto as any).primarySkills ?? (dto as any).technicalSkills ?? '')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
            }
          : {}),
        ...((dto as any).expYears !== undefined || (dto as any).totalExperienceYears !== undefined
          ? {
              totalExperienceYears: Number(
                (dto as any).expYears ?? (dto as any).totalExperienceYears ?? 0,
              ),
            }
          : {}),
        ...((dto as any).expMonths !== undefined || (dto as any).totalExperienceMonths !== undefined
          ? {
              totalExperienceMonths: Number(
                (dto as any).expMonths ?? (dto as any).totalExperienceMonths ?? 0,
              ),
            }
          : {}),
        ...((dto as any).currentAddress !== undefined || (dto as any).permanentAddress !== undefined
          ? {
              address: {
                upsert: {
                  create: {
                    currentAddress: String((dto as any).currentAddress || ''),
                    permanentAddress: String(
                      (dto as any).permanentAddress || (dto as any).currentAddress || '',
                    ),
                  },
                  update: {
                    ...((dto as any).currentAddress !== undefined
                      ? { currentAddress: String((dto as any).currentAddress || '') }
                      : {}),
                    ...((dto as any).permanentAddress !== undefined
                      ? { permanentAddress: String((dto as any).permanentAddress || '') }
                      : {}),
                  },
                },
              },
            }
          : {}),
        ...((dto as any).emergencyContact !== undefined ||
        (dto as any).emergencyContactName !== undefined ||
        (dto as any).emergencyContactRelation !== undefined
          ? {
              emergencyContact: {
                upsert: {
                  create: {
                    contactName: String((dto as any).emergencyContactName || ''),
                    relationship: String((dto as any).emergencyContactRelation || ''),
                    mobileNumber: String((dto as any).emergencyContact || ''),
                  },
                  update: {
                    ...((dto as any).emergencyContactName !== undefined
                      ? { contactName: String((dto as any).emergencyContactName || '') }
                      : {}),
                    ...((dto as any).emergencyContactRelation !== undefined
                      ? { relationship: String((dto as any).emergencyContactRelation || '') }
                      : {}),
                    ...((dto as any).emergencyContact !== undefined
                      ? { mobileNumber: String((dto as any).emergencyContact || '') }
                      : {}),
                  },
                },
              },
            }
          : {}),
        ...((dto as any).accountHolderName !== undefined ||
        (dto as any).bankName !== undefined ||
        (dto as any).ifscCode !== undefined ||
        (dto as any).accountNumber
          ? (() => {
              const rawAcct = (dto as any).accountNumber ? String((dto as any).accountNumber).trim() : '';
              const validatedAcct = rawAcct ? validateAccountNumber(rawAcct) : '';
              const rawIfsc = (dto as any).ifscCode !== undefined ? String((dto as any).ifscCode || '').trim() : '';
              const validatedIfsc = rawIfsc ? validateIfscCode(rawIfsc) : '';
              const effectiveBank = (dto as any).bankName !== undefined ? String((dto as any).bankName || '') : (existing as any).bankDetails?.bankName;
              const effectiveIfsc = validatedIfsc || (existing as any).bankDetails?.ifscCode;
              if (effectiveBank && effectiveIfsc) {
                validateBankNameMatchesIfsc(effectiveBank, effectiveIfsc);
              }
              return {
                bankDetails: {
                  upsert: {
                    create: {
                      accountHolderName: String((dto as any).accountHolderName || ''),
                      bankName: String((dto as any).bankName || ''),
                      accountNumberEncrypted: validatedAcct ? this.encryptBankAccount(validatedAcct) : '',
                      ifscCode: validatedIfsc,
                    },
                    update: {
                      ...((dto as any).accountHolderName !== undefined
                        ? { accountHolderName: String((dto as any).accountHolderName || '') }
                        : {}),
                      ...((dto as any).bankName !== undefined
                        ? { bankName: String((dto as any).bankName || '') }
                        : {}),
                      ...(validatedIfsc
                        ? { ifscCode: validatedIfsc }
                        : (dto as any).ifscCode !== undefined
                          ? { ifscCode: '' }
                          : {}),
                      ...(validatedAcct
                        ? {
                            accountNumberEncrypted: this.encryptBankAccount(validatedAcct),
                          }
                        : {}),
                    },
                  },
                },
              };
            })()
          : {}),
      },
      include: this.fullInclude,
    });
    return this.maskEmployeeBankDetails(updated);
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
    const updated = await this.prisma.employee.update({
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
    const rawRole = String(
      (user as any)?.role?.name ||
        (typeof (user as any)?.role === 'string' ? (user as any).role : '') ||
        user?.roleName ||
        '',
    )
      .toUpperCase()
      .replace(/[\s-]+/g, '_');
    const isHrOrAdmin =
      (user as any)?.isSuperAdmin === true ||
      (user as any)?.role?.isSuperAdmin === true ||
      ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN', 'COMPANY_ADMIN', 'HR_MANAGER', 'HR'].includes(
        rawRole,
      );

    if (!isHrOrAdmin && user.employeeId !== employeeId) {
      throw new ForbiddenException('You can only access your own employee profile');
    }
  }

  getJobRoles() {
    return JOB_ROLE_GROUPS;
  }

  async getTeams(companyId: string) {
    const teams = await (this.prisma as any).team.findMany({
      where: { companyId },
      include: {
        teamLeader: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true, email: true },
        },
      },
      orderBy: { name: 'asc' },
    });
    return teams.map((t: any) => ({
      id: t.id,
      name: t.name,
      teamLeaderId: t.teamLeaderId,
      teamLeaderName: t.teamLeader
        ? `${t.teamLeader.firstName || ''} ${t.teamLeader.lastName || ''}`.trim() || t.teamLeader.email
        : null,
    }));
  }

  async getTeamLeaders(companyId: string) {
    const teams = await (this.prisma as any).team.findMany({
      where: { companyId, teamLeaderId: { not: null } },
      include: {
        teamLeader: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    return teams.map((t: any) => ({
      teamId: t.id,
      teamName: t.name,
      leader: t.teamLeader,
    }));
  }

  async getEmployeeOptions(companyId: string) {
    const employees = await this.prisma.employee.findMany({
      where: { companyId, isActive: true },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        department: { select: { name: true } },
        designation: { select: { name: true } },
      },
      orderBy: { employeeCode: 'asc' },
    });

    return employees.map((e) => ({
      id: e.id,
      employeeCode: e.employeeCode,
      firstName: e.firstName,
      lastName: e.lastName,
      name: `${e.firstName} ${e.lastName}`.trim(),
      department: e.department,
      designation: e.designation,
    }));
  }

  private async syncTeamLeaderInTx(
    tx: any,
    companyId: string,
    employeeId: string,
    jobRole: string | null | undefined,
    teamId: string | null | undefined,
    isActive = true,
    employmentType?: string,
  ) {
    if (teamId) {
      const team = await tx.team.findFirst({ where: { id: teamId, companyId } });
      if (!team) {
        throw new BadRequestException('Selected team does not belong to your company');
      }
      const memberCount = await tx.employee.count({
        where: { companyId, teamId, isActive: true, id: { not: employeeId } },
      });
      if (memberCount >= MAX_TEAM_SIZE) {
        throw new BadRequestException(`Team has reached maximum capacity of ${MAX_TEAM_SIZE} members`);
      }
    }

    if (jobRole === 'Team Leader') {
      if (!isActive) {
        throw new BadRequestException('Inactive employees cannot be assigned as Team Leader');
      }
      if (employmentType && employmentType !== 'FULL_TIME') {
        throw new BadRequestException('A Team Leader must be Full Time');
      }
    }

    // Clear old leadership if role changed, deactivated, or team changed
    await tx.team.updateMany({
      where: {
        companyId,
        teamLeaderId: employeeId,
        ...(jobRole === 'Team Leader' && isActive && teamId ? { id: { not: teamId } } : {}),
      },
      data: { teamLeaderId: null },
    });

    if (jobRole === 'Team Leader' && isActive && teamId) {
      const res = await tx.team.updateMany({
        where: {
          id: teamId,
          companyId,
          OR: [{ teamLeaderId: null }, { teamLeaderId: employeeId }],
        },
        data: { teamLeaderId: employeeId },
      });
      if (res.count === 0) {
        throw new BadRequestException('This team already has a Team Leader');
      }
    }
  }

  private getFrontendUrl(): string {
    const url = this.configService.get<string>('FRONTEND_URL')?.trim();
    if (url) return url.replace(/\/$/, '');
    if ((this.configService.get<string>('nodeEnv') ?? 'development') === 'production') {
      throw new InternalServerErrorException('FRONTEND_URL is not configured');
    }
    return 'http://localhost:5173';
  }

  private getEncryptionSecret(): string {
    const secret = this.configService.get<string>('jwt.secret')?.trim();
    if (!secret) {
      throw new InternalServerErrorException('JWT_SECRET is not configured');
    }
    return secret;
  }

  private deriveAesKey(secret: string): Buffer {
    return createHash('sha256').update(secret).digest();
  }

  private getBankEncryptionKey(): Buffer {
    const bankKey = this.configService.get<string>('BANK_ENCRYPTION_KEY')?.trim();
    if (bankKey) {
      return this.deriveAesKey(bankKey);
    }
    return this.deriveAesKey(this.getEncryptionSecret());
  }

  private getLegacyJwtEncryptionKey(): Buffer | null {
    const jwtSecret = this.configService.get<string>('jwt.secret')?.trim();
    return jwtSecret ? this.deriveAesKey(jwtSecret) : null;
  }

  private decryptWithKey(parts: string[], key: Buffer): string {
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([
      decipher.update(Buffer.from(parts[2], 'hex')),
      decipher.final(),
    ]).toString('utf8');
  }

  private encryptBankAccount(accountNumber: string): string {
    const key = this.getBankEncryptionKey();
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
    try {
      if (!encrypted || typeof encrypted !== 'string') return '****';
      const parts = encrypted.split(':');
      if (parts.length === 3) {
        const bankKeySecret = this.configService.get<string>('BANK_ENCRYPTION_KEY')?.trim();
        const legacyKey = this.getLegacyJwtEncryptionKey();
        const candidateKeys: Buffer[] = [];
        if (bankKeySecret) {
          candidateKeys.push(this.deriveAesKey(bankKeySecret));
        }
        if (legacyKey) {
          candidateKeys.push(legacyKey);
        }
        for (const key of candidateKeys) {
          try {
            const decrypted = this.decryptWithKey(parts, key);
            return `****${decrypted.slice(-4) || ''}`;
          } catch {
            // Try next fallback key
          }
        }
        return '****';
      }
      return `****${encrypted.slice(-4) || ''}`;
    } catch {
      return '****';
    }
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

    const updated = await this.prisma.employee.update({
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

    const updated = await this.prisma.employee.update({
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

    const updated = await this.prisma.employee.update({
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

    try {
      return await this.prisma.employeeDocument.create({
        data: { employeeId: id, documentType, documentName, fileUrl },
      });
    } catch (err: any) {
      console.error('addDocument failed:', err);
      throw new BadRequestException(err?.message || 'Failed to save employee document');
    }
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

  async getDocumentForDownload(
    user: AuthenticatedUser,
    id: string,
    documentId: string,
  ) {
    this.assertProfileAccess(user, id);
    const doc = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId: id, employee: { companyId: user.companyId } },
    });
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }
}
