import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SuperAdminService {
  constructor(private readonly prisma: PrismaService) {}

  private getIstTodayUtc(): { todayUtc: Date; year: number; month: number; day: number } {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const year = Number(parts.find((p) => p.type === 'year')?.value ?? now.getUTCFullYear());
    const month = Number(parts.find((p) => p.type === 'month')?.value ?? now.getUTCMonth() + 1);
    const day = Number(parts.find((p) => p.type === 'day')?.value ?? now.getUTCDate());
    return {
      todayUtc: new Date(Date.UTC(year, month - 1, day)),
      year,
      month,
      day,
    };
  }

  async getOverview(companyId?: string) {
    const companyFilter = companyId ? { companyId } : {};
    const { todayUtc, year, month } = this.getIstTodayUtc();
    const sevenDaysUtc = new Date(todayUtc.getTime() + 7 * 24 * 60 * 60 * 1000);
    const sixMonthsStartUtc = new Date(Date.UTC(year, month - 6, 1));

    const [
      totalCompanies,
      totalUsers,
      totalEmployees,
      activeEmployees,
      todayAttendances,
      approvedLeavesToday,
      pendingLeaves,
      pendingAdvances,
      pendingExpenses,
      payrollAgg,
      allProjects,
      allTasks,
      payments,
      recentAuditLogs,
      upcomingEvents,
    ] = await Promise.all([
      this.prisma.company.count(companyId ? { where: { id: companyId } } : undefined),
      this.prisma.user.count({ where: companyFilter }),
      this.prisma.employee.count({ where: companyFilter }),
      this.prisma.employee.count({ where: { ...companyFilter, isActive: true } }),
      this.prisma.attendance.findMany({
        where: { ...companyFilter, date: todayUtc },
        select: { employeeId: true, status: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          ...companyFilter,
          status: 'APPROVED',
          startDate: { lte: todayUtc },
          endDate: { gte: todayUtc },
        },
        select: { employeeId: true },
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
      this.prisma.project.findMany({
        where: { ...companyFilter, isArchived: false },
        select: { id: true, status: true, deadline: true },
      }),
      this.prisma.task.findMany({
        where: companyFilter,
        select: { id: true, projectId: true, status: true, dueDate: true },
      }),
      this.prisma.clientPayment.findMany({
        where: companyFilter,
        select: { amountReceived: true, paymentDate: true, status: true },
      }),
      this.prisma.auditLog.findMany({
        where: companyFilter,
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          actorName: true,
          action: true,
          module: true,
          details: true,
          createdAt: true,
        },
      }),
      this.prisma.event.findMany({
        where: {
          ...companyFilter,
          deletedAt: null,
          status: { not: 'CANCELLED' },
          eventDate: { gte: todayUtc },
        },
        orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
        take: 6,
        select: {
          id: true,
          title: true,
          category: true,
          eventType: true,
          eventDate: true,
          startTime: true,
          endTime: true,
          location: true,
        },
      }),
    ]);

    // HR Overview: today's attendance + approved leaves today
    let presentToday = 0;
    let absentToday = 0;
    const onLeaveEmployeeIds = new Set<string>();
    for (const att of todayAttendances) {
      if (att.status === 'PRESENT' || att.status === 'HALF_DAY') {
        presentToday += 1;
      } else if (att.status === 'ABSENT') {
        absentToday += 1;
      } else if (att.status === 'ON_LEAVE') {
        onLeaveEmployeeIds.add(att.employeeId);
      }
    }
    for (const lr of approvedLeavesToday) {
      onLeaveEmployeeIds.add(lr.employeeId);
    }
    const onLeaveToday = onLeaveEmployeeIds.size;
    const totalMarked = presentToday + onLeaveToday + absentToday;
    const notMarkedToday = Math.max(0, activeEmployees - totalMarked);
    const presentPct =
      activeEmployees > 0
        ? Math.round((presentToday / activeEmployees) * 100)
        : null;

    // Pending Tasks & Overdue task map by project
    const isTaskDone = (s?: string | null) => {
      const norm = (s ?? '').trim().toLowerCase();
      return norm === 'done' || norm === 'completed';
    };
    let pendingTasks = 0;
    const projectHasOverdueTask = new Set<string>();
    const projectHasIncompleteTask = new Set<string>();
    for (const t of allTasks) {
      if (!isTaskDone(t.status)) {
        pendingTasks += 1;
        projectHasIncompleteTask.add(t.projectId);
        if (t.dueDate && t.dueDate < todayUtc) {
          projectHasOverdueTask.add(t.projectId);
        }
      }
    }

    // Active Projects & Project Overview (On Track / At Risk / Delayed)
    const closedStatuses = new Set(['completed', 'archived', 'cancelled']);
    const activeProjectList = allProjects.filter(
      (p) => !closedStatuses.has((p.status ?? '').trim().toLowerCase()),
    );
    let onTrack = 0;
    let atRisk = 0;
    let delayed = 0;
    for (const p of activeProjectList) {
      const statusNorm = (p.status ?? '').trim().toLowerCase();
      const isDelayed = p.deadline !== null && p.deadline < todayUtc;
      const isDueSoonWithOpenTasks =
        p.deadline !== null &&
        p.deadline >= todayUtc &&
        p.deadline <= sevenDaysUtc &&
        projectHasIncompleteTask.has(p.id);
      const isAtRisk =
        !isDelayed &&
        (statusNorm === 'on hold' ||
          isDueSoonWithOpenTasks ||
          projectHasOverdueTask.has(p.id));

      if (isDelayed) {
        delayed += 1;
      } else if (isAtRisk) {
        atRisk += 1;
      } else {
        onTrack += 1;
      }
    }

    // Finance Summary: collected payments (exclude Cancelled)
    const validPayments = payments.filter(
      (p) => (p.status ?? '').trim().toLowerCase() !== 'cancelled',
    );
    const totalRevenue = validPayments.reduce(
      (sum, p) => sum + Number(p.amountReceived ?? 0),
      0,
    );

    const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthBuckets: Array<{ key: string; m: string; v: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(year, month - 1 - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      monthBuckets.push({
        key,
        m: monthLabels[d.getUTCMonth()],
        v: 0,
      });
    }
    const bucketMap = new Map(monthBuckets.map((b) => [b.key, b]));
    for (const p of validPayments) {
      if (p.paymentDate >= sixMonthsStartUtc) {
        const pd = p.paymentDate;
        const key = `${pd.getUTCFullYear()}-${String(pd.getUTCMonth() + 1).padStart(2, '0')}`;
        const bucket = bucketMap.get(key);
        if (bucket) {
          bucket.v += Number(p.amountReceived ?? 0);
        }
      }
    }
    const monthlyPayments = monthBuckets.map(({ m, v }) => ({ m, v }));
    const prevMonthRev = monthlyPayments[monthlyPayments.length - 2]?.v ?? 0;
    const curMonthRev = monthlyPayments[monthlyPayments.length - 1]?.v ?? 0;
    const revenueDeltaPct =
      prevMonthRev > 0
        ? Math.round(((curMonthRev - prevMonthRev) / prevMonthRev) * 100)
        : null;

    return {
      totalCompanies,
      totalUsers,
      totalEmployees,
      activeEmployees,
      presentToday,
      onLeaveToday,
      pendingApprovals: pendingLeaves + pendingAdvances + pendingExpenses,
      totalMonthlyPayroll: Number(payrollAgg._sum.netSalary ?? 0),
      totalRevenue,
      kpis: {
        activeEmployees,
        activeProjects: activeProjectList.length,
        totalRevenue,
        pendingTasks,
        revenueDeltaPct,
        revenueSparkline: monthlyPayments.some((x) => x.v > 0)
          ? monthlyPayments.map((x) => ({ v: x.v }))
          : null,
      },
      hrOverview: {
        presentToday,
        onLeaveToday,
        absentToday,
        notMarkedToday,
        totalMarked,
        activeEmployees,
        presentPct,
      },
      projectOverview: {
        totalActive: activeProjectList.length,
        onTrack,
        atRisk,
        delayed,
      },
      financeSummary: {
        totalRevenue,
        deltaPct: revenueDeltaPct,
        monthlyPayments,
      },
      recentActivities: recentAuditLogs,
      upcomingEvents,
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

  async getMonitoring(companyId?: string) {
    const companyFilter = companyId ? { companyId } : {};

    const [
      users,
      tasks,
      projects,
      hrActivities,
      teams,
      payments,
      auditLogs,
      departments,
      roles,
    ] = await Promise.all([
      this.prisma.user.findMany({
        where: companyFilter,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          isActive: true,
          createdAt: true,
          role: { select: { id: true, name: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              isActive: true,
              department: { select: { name: true } },
              designation: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.task.findMany({
        where: companyFilter,
        orderBy: { updatedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueDate: true,
          assignedByName: true,
          project: { select: { id: true, name: true, code: true } },
          assignedEmployee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.project.findMany({
        where: { ...companyFilter, isArchived: false },
        orderBy: { updatedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          priority: true,
          deadline: true,
          projectValue: true,
          client: { select: { name: true } },
          manager: { select: { firstName: true, lastName: true } },
          teamLeader: {
            select: {
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
          _count: { select: { tasks: true } },
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: companyFilter,
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          leaveType: true,
          startDate: true,
          endDate: true,
          days: true,
          status: true,
          createdAt: true,
          employee: {
            select: {
              firstName: true,
              lastName: true,
              employeeCode: true,
              department: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.team.findMany({
        where: companyFilter,
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          teamLeader: {
            select: {
              firstName: true,
              lastName: true,
              isActive: true,
              department: { select: { name: true } },
            },
          },
          _count: {
            select: {
              members: { where: { isActive: true } },
            },
          },
        },
      }),
      this.prisma.clientPayment.findMany({
        where: companyFilter,
        orderBy: { paymentDate: 'desc' },
        take: 50,
        select: {
          id: true,
          paymentCode: true,
          amountReceived: true,
          paymentDate: true,
          paymentMethod: true,
          referenceNumber: true,
          status: true,
          client: { select: { name: true } },
          project: { select: { name: true, code: true } },
        },
      }),
      this.prisma.auditLog.findMany({
        where: companyFilter,
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          actorName: true,
          action: true,
          module: true,
          recordId: true,
          details: true,
          createdAt: true,
        },
      }),
      this.prisma.department.findMany({
        where: companyFilter,
        select: { name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.role.findMany({
        where: companyFilter,
        select: { name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      users: users.map((u) => ({
        id: u.id,
        name: `${u.firstName} ${u.lastName}`.trim() || u.email,
        email: u.email,
        role: u.role?.name ?? '—',
        department: u.employee?.department?.name ?? '—',
        designation: u.employee?.designation?.name ?? '—',
        employeeCode: u.employee?.employeeCode ?? '—',
        status: u.isActive ? 'Active' : 'Inactive',
        createdAt: u.createdAt,
      })),
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        project: t.project?.name ?? '—',
        projectCode: t.project?.code ?? '',
        assignee: t.assignedEmployee
          ? `${t.assignedEmployee.firstName} ${t.assignedEmployee.lastName}`.trim()
          : 'Unassigned',
        department: t.assignedEmployee?.department?.name ?? '—',
        priority: t.priority,
        status: t.status,
        dueDate: t.dueDate,
        assignedBy: t.assignedByName ?? '—',
      })),
      projects: projects.map((p) => ({
        id: p.id,
        code: p.code ?? '—',
        name: p.name,
        clientName: p.client?.name ?? '—',
        manager: p.manager
          ? `${p.manager.firstName} ${p.manager.lastName}`.trim()
          : '—',
        teamLeader: p.teamLeader
          ? `${p.teamLeader.firstName} ${p.teamLeader.lastName}`.trim()
          : '—',
        department: p.teamLeader?.department?.name ?? '—',
        status: p.status,
        priority: p.priority ?? 'Medium',
        deadline: p.deadline,
        taskCount: p._count.tasks,
        projectValue: p.projectValue !== null ? Number(p.projectValue) : null,
      })),
      hrActivities: hrActivities.map((h) => ({
        id: h.id,
        employee: `${h.employee.firstName} ${h.employee.lastName}`.trim(),
        employeeCode: h.employee.employeeCode,
        department: h.employee.department?.name ?? '—',
        leaveType: h.leaveType,
        startDate: h.startDate,
        endDate: h.endDate,
        days: h.days,
        status: h.status,
        createdAt: h.createdAt,
      })),
      teams: teams.map((tm) => ({
        id: tm.id,
        name: tm.name,
        teamLead:
          tm.teamLeader && tm.teamLeader.isActive
            ? `${tm.teamLeader.firstName} ${tm.teamLeader.lastName}`.trim()
            : '—',
        department: '—',
        memberCount: tm._count.members,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        paymentCode: p.paymentCode,
        clientName: p.client?.name ?? '—',
        projectName: p.project?.name ?? '—',
        amountReceived: Number(p.amountReceived ?? 0),
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        referenceNumber: p.referenceNumber ?? '—',
        status: p.status,
      })),
      auditLogs,
      departments: departments.map((d) => d.name),
      roles: roles.map((r) => r.name),
    };
  }
}
