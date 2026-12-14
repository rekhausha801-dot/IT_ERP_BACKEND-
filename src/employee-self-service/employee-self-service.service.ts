import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ApplyLeaveDto } from './dto/employee-self-service.dto';

@Injectable()
export class EmployeeSelfServiceService {
  constructor(private readonly prisma: PrismaService) {}

  async getLeaves(employeeId: string | null | undefined) {
    if (!employeeId) {
      return [];
    }
    return this.prisma.leaveRequest.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async applyLeave(
    companyId: string,
    employeeId: string | null | undefined,
    dto: ApplyLeaveDto,
  ) {
    if (!employeeId) {
      throw new BadRequestException('Employee profile not linked to user');
    }
    return this.prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId,
        leaveType: dto.leaveType,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        days: dto.days,
        reason: dto.reason,
        status: 'PENDING',
      },
    });
  }

  async cancelLeave(employeeId: string | null | undefined, leaveId: string) {
    if (!employeeId) {
      throw new BadRequestException('Employee profile not linked to user');
    }
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, employeeId },
    });
    if (!leave) {
      throw new NotFoundException('Leave request not found');
    }
    return this.prisma.leaveRequest.update({
      where: { id: leaveId },
      data: { status: 'CANCELLED' },
    });
  }

  async getSalaryFinance(employeeId: string | null | undefined) {
    if (!employeeId) {
      return {
        basicSalary: 0,
        advances: [],
        expenseClaims: [],
        payslips: [],
      };
    }

    const [employee, advances, expenseClaims, payslips] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { basicSalary: true },
      }),
      this.prisma.advanceRequest.findMany({
        where: { employeeId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.expenseClaim.findMany({
        where: { employeeId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.payslip.findMany({
        where: { employeeId },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
      }),
    ]);

    return {
      basicSalary: employee?.basicSalary ?? 0,
      advances,
      expenseClaims,
      payslips,
    };
  }
}
