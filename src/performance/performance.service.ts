import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { ReviewPerformanceDto } from './dto/performance.dto';

export function getCurrentReviewCycle(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? date.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? date.getUTCMonth() + 1);
  const quarter = Math.floor((month - 1) / 3) + 1;
  return `Q${quarter} ${year}`;
}

@Injectable()
export class PerformanceService {
  constructor(private readonly prisma: PrismaService) {}

  private normalizeRole(roleName?: string | null): string {
    return (roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
  }

  private isProjectManagerOnly(roleName?: string | null): boolean {
    return this.normalizeRole(roleName) === 'PROJECT_MANAGER';
  }

  private isCompletedTask(status?: string | null): boolean {
    const s = (status || '').trim().toLowerCase();
    return s === 'done' || s === 'completed';
  }

  async findAll(user: AuthenticatedUser, reviewCycleParam?: string) {
    const reviewCycle = reviewCycleParam?.trim() || getCurrentReviewCycle();
    const isPm = this.isProjectManagerOnly(user.roleName);

    const projects = await this.prisma.project.findMany({
      where: {
        companyId: user.companyId,
        isArchived: false,
        ...(isPm ? { managerId: user.id } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        teamLeaderId: true,
        projectMembers: {
          select: { employeeId: true },
        },
        tasks: {
          select: {
            assignedEmployeeId: true,
            status: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const empProjectMap = new Map<string, Map<string, { id: string; code: string | null; name: string }>>();
    const empTaskStats = new Map<string, { assigned: number; completed: number }>();

    const addEmployeeProject = (
      empId: string | null | undefined,
      proj: { id: string; code: string | null; name: string },
    ) => {
      if (!empId) return;
      if (!empProjectMap.has(empId)) {
        empProjectMap.set(empId, new Map());
      }
      empProjectMap.get(empId)!.set(proj.id, {
        id: proj.id,
        code: proj.code,
        name: proj.name,
      });
    };

    for (const proj of projects) {
      addEmployeeProject(proj.teamLeaderId, proj);
      for (const m of proj.projectMembers) {
        addEmployeeProject(m.employeeId, proj);
      }
      for (const t of proj.tasks) {
        if (!t.assignedEmployeeId) continue;
        addEmployeeProject(t.assignedEmployeeId, proj);
        const cur = empTaskStats.get(t.assignedEmployeeId) || { assigned: 0, completed: 0 };
        cur.assigned += 1;
        if (this.isCompletedTask(t.status)) {
          cur.completed += 1;
        }
        empTaskStats.set(t.assignedEmployeeId, cur);
      }
    }

    const scopedEmployeeIds = Array.from(empProjectMap.keys());
    if (isPm && scopedEmployeeIds.length === 0) {
      return {
        reviewCycle,
        isProjectManagerScope: true,
        items: [],
        summary: {
          averagePerformance: 0,
          topPerformers: 0,
          pendingAppraisals: 0,
          targetAchievementPct: 0,
        },
      };
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: user.companyId,
        isActive: true,
        ...(isPm ? { id: { in: scopedEmployeeIds } } : {}),
      },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        department: { select: { name: true } },
        designation: { select: { name: true } },
      },
      orderBy: { employeeCode: 'asc' },
    });

    const appraisals = await this.prisma.performanceAppraisal.findMany({
      where: {
        companyId: user.companyId,
        reviewCycle,
        employeeId: { in: employees.map((e) => e.id) },
      },
      include: {
        reviewedBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    const appraisalByEmp = new Map(appraisals.map((a) => [a.employeeId, a]));

    const items = employees.map((emp) => {
      const stats = empTaskStats.get(emp.id) || { assigned: 0, completed: 0 };
      const score =
        stats.assigned > 0
          ? Math.round((stats.completed / stats.assigned) * 100)
          : null;
      const empProjects = Array.from(empProjectMap.get(emp.id)?.values() ?? []);
      const appraisal = appraisalByEmp.get(emp.id);

      const isSelf = Boolean(emp.userId && emp.userId === user.id);
      const lockedByOtherPm =
        isPm &&
        appraisal?.rating != null &&
        Boolean(appraisal.reviewedById) &&
        appraisal.reviewedById !== user.id;

      const reviewerName = appraisal?.reviewedBy
        ? `${appraisal.reviewedBy.firstName || ''} ${appraisal.reviewedBy.lastName || ''}`.trim() ||
          appraisal.reviewedBy.email
        : null;

      return {
        employeeId: emp.id,
        empId: emp.employeeCode,
        name: `${emp.firstName} ${emp.lastName}`.trim(),
        department: emp.department?.name || 'Unassigned',
        role: emp.designation?.name || 'Employee',
        projects: empProjects,
        assignedGoals: stats.assigned,
        completedGoals: stats.completed,
        score,
        rating: appraisal?.rating ?? null,
        reviewCycle,
        status: (appraisal?.status as 'Pending' | 'In Review' | 'Completed') || 'Pending',
        kpiSummary: appraisal?.kpiSummary ?? '',
        lastReviewedBy: reviewerName,
        lastReviewedById: appraisal?.reviewedById ?? null,
        lastReviewedAt: appraisal?.reviewedAt
          ? appraisal.reviewedAt.toISOString().slice(0, 10)
          : null,
        canReview: !isSelf && !lockedByOtherPm,
        reviewLockReason: isSelf
          ? 'You cannot review yourself'
          : lockedByOtherPm
            ? 'Already rated by another Project Manager'
            : null,
      };
    });

    const scoredItems = items.filter((i) => i.score !== null);
    const averagePerformance = scoredItems.length
      ? Math.round(
          scoredItems.reduce((sum, i) => sum + (i.score ?? 0), 0) /
            scoredItems.length,
        )
      : 0;
    const topPerformers = scoredItems.filter((i) => (i.score ?? 0) >= 88).length;
    const pendingAppraisals = items.filter((i) => i.status !== 'Completed').length;
    const totalAssigned = items.reduce((s, i) => s + i.assignedGoals, 0);
    const totalCompleted = items.reduce((s, i) => s + i.completedGoals, 0);
    const targetAchievementPct = totalAssigned
      ? Math.round((totalCompleted / totalAssigned) * 100)
      : 0;

    return {
      reviewCycle,
      isProjectManagerScope: isPm,
      items,
      summary: {
        averagePerformance,
        topPerformers,
        pendingAppraisals,
        targetAchievementPct,
      },
    };
  }

  async reviewEmployee(
    user: AuthenticatedUser,
    employeeId: string,
    dto: ReviewPerformanceDto,
  ) {
    const reviewCycle = dto.reviewCycle?.trim() || getCurrentReviewCycle();
    const isPm = this.isProjectManagerOnly(user.roleName);

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId: user.companyId, isActive: true },
      select: { id: true, userId: true, firstName: true, lastName: true },
    });

    if (!employee) {
      throw new NotFoundException('Active employee not found in your company');
    }

    if (employee.userId && employee.userId === user.id) {
      throw new ForbiddenException('You cannot review your own performance');
    }

    if (isPm) {
      const managesEmployee = await this.prisma.project.findFirst({
        where: {
          companyId: user.companyId,
          isArchived: false,
          managerId: user.id,
          OR: [
            { teamLeaderId: employeeId },
            { projectMembers: { some: { employeeId } } },
            { tasks: { some: { assignedEmployeeId: employeeId } } },
          ],
        },
        select: { id: true },
      });

      if (!managesEmployee) {
        throw new ForbiddenException(
          'You can only review employees assigned to projects you manage',
        );
      }
    }

    const existing = await this.prisma.performanceAppraisal.findUnique({
      where: {
        companyId_employeeId_reviewCycle: {
          companyId: user.companyId,
          employeeId,
          reviewCycle,
        },
      },
    });

    if (
      isPm &&
      existing?.rating != null &&
      existing.reviewedById &&
      existing.reviewedById !== user.id
    ) {
      throw new ForbiddenException(
        'This appraisal has already been rated by another Project Manager',
      );
    }

    const saved = await this.prisma.performanceAppraisal.upsert({
      where: {
        companyId_employeeId_reviewCycle: {
          companyId: user.companyId,
          employeeId,
          reviewCycle,
        },
      },
      create: {
        companyId: user.companyId,
        employeeId,
        reviewCycle,
        rating: dto.rating ?? null,
        status: dto.status,
        kpiSummary: dto.kpiSummary?.trim() || null,
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
      update: {
        ...(dto.rating !== undefined ? { rating: dto.rating } : {}),
        status: dto.status,
        ...(dto.kpiSummary !== undefined
          ? { kpiSummary: dto.kpiSummary.trim() || null }
          : {}),
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    });

    return saved;
  }

  async findMyReview(user: AuthenticatedUser) {
    const reviewCycle = getCurrentReviewCycle();
    const employee = await this.prisma.employee.findFirst({
      where: {
        companyId: user.companyId,
        userId: user.id,
        isActive: true,
      },
      select: { id: true },
    });

    if (!employee) {
      return {
        reviewCycle,
        status: 'Pending',
        projects: [] as string[],
      };
    }

    const [appraisal, employeeProjects] = await Promise.all([
      this.prisma.performanceAppraisal.findUnique({
        where: {
          companyId_employeeId_reviewCycle: {
            companyId: user.companyId,
            employeeId: employee.id,
            reviewCycle,
          },
        },
        include: {
          reviewedBy: {
            select: { firstName: true, lastName: true, email: true },
          },
        },
      }),
      this.prisma.project.findMany({
        where: {
          companyId: user.companyId,
          isArchived: false,
          OR: [
            { teamLeaderId: employee.id },
            { projectMembers: { some: { employeeId: employee.id } } },
            { tasks: { some: { assignedEmployeeId: employee.id } } },
          ],
        },
        select: { name: true },
        orderBy: [{ code: 'asc' }, { name: 'asc' }],
      }),
    ]);

    const projects = Array.from(
      new Set(
        employeeProjects
          .map((p) => p.name?.trim())
          .filter((name): name is string => Boolean(name)),
      ),
    );

    if (!appraisal || appraisal.status !== 'Completed') {
      return {
        reviewCycle,
        status: appraisal?.status || 'Pending',
        projects,
      };
    }

    const reviewedBy = appraisal.reviewedBy
      ? `${appraisal.reviewedBy.firstName || ''} ${appraisal.reviewedBy.lastName || ''}`.trim() ||
        appraisal.reviewedBy.email
      : null;

    return {
      reviewCycle,
      status: 'Completed',
      projects,
      rating: appraisal.rating ?? null,
      kpiSummary: appraisal.kpiSummary ?? null,
      reviewedBy,
      reviewedAt: appraisal.reviewedAt
        ? appraisal.reviewedAt.toISOString().slice(0, 10)
        : null,
    };
  }
}
