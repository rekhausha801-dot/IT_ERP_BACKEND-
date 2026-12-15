import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SuperAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(companyId?: string) {
    const companyFilter = companyId ? { companyId } : {};
    const today = new Date();
    const todayUtc = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
    );

    const [
      totalCompanies,
      totalUsers,
      totalEmployees,
      activeEmployees,
      presentToday,
      onLeaveToday,
      pendingLeaves,
      pendingAdvances,
      pendingExpenses,
      payrollAgg,
    ] = await Promise.all([
      this.prisma.company.count(companyId ? { where: { id: companyId } } : undefined),
      this.prisma.user.count({ where: companyFilter }),
      this.prisma.employee.count({ where: companyFilter }),
      this.prisma.employee.count({ where: { ...companyFilter, isActive: true } }),
      this.prisma.attendance.count({
        where: { ...companyFilter, date: todayUtc, status: 'PRESENT' },
      }),
      this.prisma.attendance.count({
        where: { ...companyFilter, date: todayUtc, status: 'ON_LEAVE' },
      }),
      this.prisma.leaveRequest.count({
        where: { ...companyFilter, status: 'PENDING' },
      }),
      this.prisma.advanceRequest.count({
        where: { ...companyFilter, status: 'PENDING' },
      }),
      this.prisma.expenseClaim.count({
        where: { ...companyFilter, status: 'PENDING' },
      }),
      this.prisma.payslip.aggregate({
        where: companyFilter,
        _sum: { netSalary: true },
      }),
    ]);

    return {
      totalCompanies,
      totalUsers,
      totalEmployees,
      activeEmployees,
      presentToday,
      onLeaveToday,
      pendingApprovals: pendingLeaves + pendingAdvances + pendingExpenses,
      totalMonthlyPayroll: Number(payrollAgg._sum.netSalary ?? 0),
      totalRevenue: 0,
    };
  }

  async getCompanyStatistics(companyId?: string) {
    const companies = await this.prisma.company.findMany({
      where: companyId ? { id: companyId } : undefined,
      include: {
        _count: { select: { employees: true, users: true, projects: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const departments = await this.prisma.department.findMany({
      where: companyId ? { companyId } : undefined,
      include: { _count: { select: { employees: true } } },
    });

    return {
      companies: companies.map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        type: c.type,
        employeesCount: c._count.employees,
        usersCount: c._count.users,
        projectsCount: c._count.projects,
      })),
      departments: departments.map((d) => ({
        id: d.id,
        name: d.name,
        employeesCount: d._count.employees,
      })),
    };
  }

  async getAttendanceStatistics(companyId?: string) {
    const where = companyId ? { companyId } : {};
    const grouped = await this.prisma.attendance.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
    });

    return grouped.map((g) => ({
      status: g.status,
      count: g._count._all,
    }));
  }

  async getPayrollStatistics(companyId?: string) {
    const where = companyId ? { companyId } : {};
    const grouped = await this.prisma.payslip.groupBy({
      by: ['year', 'month'],
      where,
      _sum: { netSalary: true },
      orderBy: [{ year: 'asc' }, { month: 'asc' }],
      take: 12,
    });

    return grouped.map((g) => ({
      period: `${g.year}-${String(g.month).padStart(2, '0')}`,
      totalNetSalary: Number(g._sum.netSalary ?? 0),
    }));
  }

  async getRecentActivities(companyId?: string) {
    const where = companyId ? { companyId } : {};
    const [recentCompanies, recentUsers, recentLogs] = await Promise.all([
      this.prisma.company.findMany({
        where: companyId ? { id: companyId } : undefined,
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          isActive: true,
          createdAt: true,
          role: { select: { name: true } },
          company: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      this.prisma.eventActivityLog.findMany({
        where: companyId ? { event: { companyId } } : undefined,
        include: {
          user: { select: { firstName: true, lastName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    return { recentCompanies, recentUsers, recentLogs };
  }

  async getPendingApprovals(companyId?: string) {
    const where = companyId ? { companyId, status: 'PENDING' as const } : { status: 'PENDING' as const };
    const [leaves, advances, expenses] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where,
        include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.advanceRequest.findMany({
        where,
        include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.expenseClaim.findMany({
        where,
        include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    return { leaves, advances, expenses };
  }
}
