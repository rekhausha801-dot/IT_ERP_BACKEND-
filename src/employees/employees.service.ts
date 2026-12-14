import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateDepartmentDto,
  CreateEmployeeDto,
  EmployeeQueryDto,
  UpdateEmployeeDto,
} from './dto/employee.dto';

@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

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
    const employeeCode =
      dto.employeeCode ?? `EMP-${Math.floor(1000 + Math.random() * 9000)}`;
    const tempPassword = randomBytes(6).toString('hex');
    const passwordHash = await bcrypt.hash(tempPassword, 10);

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

    const user = await this.prisma.user.create({
      data: {
        companyId,
        roleId: defaultRole.id,
        loginId: employeeCode,
        email: dto.email,
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
      },
    });

    const employee = await this.prisma.employee.create({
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

    return {
      ...employee,
      credentials: {
        loginId: employeeCode,
        emailSent: false,
      },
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
}
