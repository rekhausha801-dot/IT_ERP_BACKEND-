import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateResourceAllocationDto,
  UpdateResourceAllocationDto,
} from './dto/resource-allocation.dto';

@Injectable()
export class ResourceAllocationsService {
  constructor(private readonly prisma: PrismaService) {}

  private calculateMetrics(
    startDate: Date,
    endDate: Date,
    hoursPerDay: number,
    allocationPercentage: number,
    hourlyCost: number,
  ) {
    if (endDate < startDate) {
      throw new BadRequestException('End date must be on or after start date');
    }
    const msPerDay = 1000 * 60 * 60 * 24;
    const days = Math.max(
      1,
      Math.floor((endDate.getTime() - startDate.getTime()) / msPerDay) + 1,
    );
    const estimatedHours = Math.round(
      days * hoursPerDay * (allocationPercentage / 100),
    );
    const resourceCost = Number((estimatedHours * hourlyCost).toFixed(2));
    return { estimatedHours, resourceCost };
  }

  private async ensureWithinCapacity(
    companyId: string,
    employeeId: string,
    startDate: Date,
    endDate: Date,
    newPercentage: number,
    excludeId?: string,
  ) {
    const overlapping = await this.prisma.resourceAllocation.findMany({
      where: {
        companyId,
        employeeId,
        status: 'Active',
        ...(excludeId ? { id: { not: excludeId } } : {}),
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: { allocationPercentage: true },
    });

    const existingPct = overlapping.reduce(
      (sum, item) => sum + item.allocationPercentage,
      0,
    );
    if (existingPct + newPercentage > 100) {
      throw new BadRequestException(
        `Employee active allocation for overlapping dates would be ${existingPct + newPercentage}%, which exceeds 100%`,
      );
    }
  }

  private mapAllocation(
    row: any,
    activeTotalByEmployee: Map<string, number>,
  ) {
    const totalPct = activeTotalByEmployee.get(row.employeeId) ?? row.allocationPercentage;
    const availabilityStatus =
      row.status === 'Released'
        ? 'Released'
        : totalPct > 100
          ? 'Overallocated'
          : totalPct === 100
            ? 'Fully Allocated'
            : 'Partially Allocated';

    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeCode: row.employee?.employeeCode ?? row.employeeId,
      employeeName: row.employee
        ? `${row.employee.firstName} ${row.employee.lastName}`.trim()
        : '',
      department: row.employee?.department?.name ?? '—',
      designation: row.employee?.designation?.name ?? '',
      clientName: row.project?.client?.name ?? '—',
      projectId: row.projectId,
      projectCode: row.project?.projectCode ?? '',
      projectName: row.project?.name ?? '',
      assignedRole: row.assignedRole,
      milestone: row.milestoneName ?? '',
      allocationType: row.allocationType,
      allocationPercentage: row.allocationPercentage,
      startDate: row.startDate.toISOString().slice(0, 10),
      endDate: row.endDate.toISOString().slice(0, 10),
      hoursPerDay: Number(row.hoursPerDay),
      hourlyCost: Number(row.hourlyCost),
      estimatedHours: row.estimatedHours,
      resourceCost: Number(row.resourceCost),
      status: row.status,
      availabilityStatus,
    };
  }

  async findAll(companyId: string, userId?: string, roleName?: string) {
    const roleNorm = (roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    const isPm = roleNorm === 'PROJECT_MANAGER';

    const rows = await this.prisma.resourceAllocation.findMany({
      where: {
        companyId,
        ...(isPm && userId ? { project: { managerId: userId } } : {}),
      },
      include: {
        employee: {
          include: {
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        project: {
          include: {
            client: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const activeTotalByEmployee = new Map<string, number>();
    for (const r of rows) {
      if (r.status === 'Active') {
        activeTotalByEmployee.set(
          r.employeeId,
          (activeTotalByEmployee.get(r.employeeId) ?? 0) + r.allocationPercentage,
        );
      }
    }

    return rows.map((r) => this.mapAllocation(r, activeTotalByEmployee));
  }

  async create(
    companyId: string,
    dto: CreateResourceAllocationDto,
    userId?: string,
    roleName?: string,
  ) {
    const [employee, project] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: dto.employeeId, companyId },
        select: { id: true },
      }),
      this.prisma.project.findFirst({
        where: { id: dto.projectId, companyId },
        select: { id: true, managerId: true },
      }),
    ]);

    if (!employee) {
      throw new NotFoundException('Employee not found in this company');
    }
    if (!project) {
      throw new NotFoundException('Project not found in this company');
    }
    const roleNorm = (roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    if (roleNorm === 'PROJECT_MANAGER' && userId && project.managerId !== userId) {
      throw new ForbiddenException('You can only allocate resources to projects you manage');
    }

    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    const hoursPerDay = dto.hoursPerDay ?? 8;
    const hourlyCost = dto.hourlyCost ?? 0;

    const { estimatedHours, resourceCost } = this.calculateMetrics(
      startDate,
      endDate,
      hoursPerDay,
      dto.allocationPercentage,
      hourlyCost,
    );

    await this.ensureWithinCapacity(
      companyId,
      dto.employeeId,
      startDate,
      endDate,
      dto.allocationPercentage,
    );

    const created = await this.prisma.resourceAllocation.create({
      data: {
        companyId,
        employeeId: dto.employeeId,
        projectId: dto.projectId,
        milestoneName: dto.milestoneName ?? null,
        assignedRole: dto.assignedRole,
        allocationType: dto.allocationType ?? 'Full-time',
        allocationPercentage: dto.allocationPercentage,
        startDate,
        endDate,
        hoursPerDay,
        hourlyCost,
        estimatedHours,
        resourceCost,
        status: 'Active',
      },
      include: {
        employee: {
          include: {
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        project: {
          include: {
            client: { select: { name: true } },
          },
        },
      },
    });

    const activeTotalByEmployee = new Map<string, number>();
    activeTotalByEmployee.set(created.employeeId, created.allocationPercentage);
    return this.mapAllocation(created, activeTotalByEmployee);
  }

  async update(
    companyId: string,
    id: string,
    dto: UpdateResourceAllocationDto,
    userId?: string,
    roleName?: string,
  ) {
    const existing = await this.prisma.resourceAllocation.findFirst({
      where: { id, companyId },
      include: { project: { select: { managerId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Resource allocation not found');
    }
    const roleNorm = (roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    if (
      roleNorm === 'PROJECT_MANAGER' &&
      userId &&
      existing.project?.managerId !== userId
    ) {
      throw new ForbiddenException('You can only modify allocations for projects you manage');
    }

    const employeeId = dto.employeeId ?? existing.employeeId;
    const projectId = dto.projectId ?? existing.projectId;

    if (dto.employeeId && dto.employeeId !== existing.employeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.employeeId, companyId },
        select: { id: true },
      });
      if (!emp) throw new NotFoundException('Employee not found in this company');
    }
    if (dto.projectId && dto.projectId !== existing.projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: dto.projectId, companyId },
        select: { id: true, managerId: true },
      });
      if (!proj) throw new NotFoundException('Project not found in this company');
      if (roleNorm === 'PROJECT_MANAGER' && userId && proj.managerId !== userId) {
        throw new ForbiddenException('You can only allocate resources to projects you manage');
      }
    }

    const startDate = dto.startDate ? new Date(dto.startDate) : existing.startDate;
    const endDate = dto.endDate ? new Date(dto.endDate) : existing.endDate;
    const hoursPerDay = dto.hoursPerDay ?? Number(existing.hoursPerDay);
    const hourlyCost = dto.hourlyCost ?? Number(existing.hourlyCost);
    const allocationPercentage =
      dto.allocationPercentage ?? existing.allocationPercentage;

    const { estimatedHours, resourceCost } = this.calculateMetrics(
      startDate,
      endDate,
      hoursPerDay,
      allocationPercentage,
      hourlyCost,
    );

    if (existing.status === 'Active') {
      await this.ensureWithinCapacity(
        companyId,
        employeeId,
        startDate,
        endDate,
        allocationPercentage,
        id,
      );
    }

    const updated = await this.prisma.resourceAllocation.update({
      where: { id },
      data: {
        employeeId,
        projectId,
        milestoneName:
          dto.milestoneName !== undefined ? dto.milestoneName : existing.milestoneName,
        assignedRole: dto.assignedRole ?? existing.assignedRole,
        allocationType: dto.allocationType ?? existing.allocationType,
        allocationPercentage,
        startDate,
        endDate,
        hoursPerDay,
        hourlyCost,
        estimatedHours,
        resourceCost,
      },
      include: {
        employee: {
          include: {
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        project: {
          include: {
            client: { select: { name: true } },
          },
        },
      },
    });

    const activeTotalByEmployee = new Map<string, number>();
    activeTotalByEmployee.set(updated.employeeId, updated.allocationPercentage);
    return this.mapAllocation(updated, activeTotalByEmployee);
  }

  async release(
    companyId: string,
    id: string,
    userId?: string,
    roleName?: string,
  ) {
    const existing = await this.prisma.resourceAllocation.findFirst({
      where: { id, companyId },
      include: { project: { select: { managerId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Resource allocation not found');
    }
    const roleNorm = (roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    if (
      roleNorm === 'PROJECT_MANAGER' &&
      userId &&
      existing.project?.managerId !== userId
    ) {
      throw new ForbiddenException('You can only release allocations for projects you manage');
    }

    await this.prisma.resourceAllocation.update({
      where: { id },
      data: { status: 'Released' },
    });

    return { id, status: 'Released' };
  }

  async getEmployeeWorkload(
    companyId: string,
    userId?: string,
    roleName?: string,
  ) {
    const projectWhere =
      roleName === 'PROJECT_MANAGER' && userId
        ? { companyId, managerId: userId }
        : { companyId };

    const [allocations, tasks] = await Promise.all([
      this.prisma.resourceAllocation.findMany({
        where: {
          companyId,
          status: { not: 'Released' },
          project: projectWhere,
        },
        include: {
          employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          project: {
            select: {
              id: true,
              name: true,
              status: true,
              manager: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
      this.prisma.task.findMany({
        where: {
          companyId,
          assignedEmployeeId: { not: null },
          project: projectWhere,
        },
        include: {
          assignedEmployee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          project: {
            select: {
              id: true,
              name: true,
              status: true,
              manager: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
    ]);

    const map = new Map<
      string,
      {
        key: string;
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        projectId: string;
        projectName: string;
        projectManagerName: string;
        taskCount: number;
        taskNames: string[];
        allocationPercentage: number | null;
        status: string;
      }
    >();

    for (const a of allocations) {
      const key = `${a.employeeId}::${a.projectId}`;
      const mgr = a.project?.manager
        ? `${a.project.manager.firstName} ${a.project.manager.lastName}`.trim()
        : '—';
      map.set(key, {
        key,
        employeeId: a.employeeId,
        employeeCode: a.employee?.employeeCode || '',
        employeeName: a.employee
          ? `${a.employee.firstName} ${a.employee.lastName}`.trim()
          : '—',
        projectId: a.projectId,
        projectName: a.project?.name || '—',
        projectManagerName: mgr,
        taskCount: 0,
        taskNames: [],
        allocationPercentage: Number(a.allocationPercentage ?? 0),
        status: a.project?.status || a.status || 'Active',
      });
    }

    for (const t of tasks) {
      if (!t.assignedEmployeeId || !t.assignedEmployee) continue;
      const key = `${t.assignedEmployeeId}::${t.projectId}`;
      const existing = map.get(key);
      if (existing) {
        existing.taskCount += 1;
        existing.taskNames.push(t.title);
      } else {
        const mgr = t.project?.manager
          ? `${t.project.manager.firstName} ${t.project.manager.lastName}`.trim()
          : '—';
        map.set(key, {
          key,
          employeeId: t.assignedEmployeeId,
          employeeCode: t.assignedEmployee.employeeCode || '',
          employeeName: `${t.assignedEmployee.firstName} ${t.assignedEmployee.lastName}`.trim(),
          projectId: t.projectId,
          projectName: t.project?.name || '—',
          projectManagerName: mgr,
          taskCount: 1,
          taskNames: [t.title],
          allocationPercentage: null,
          status: t.project?.status || 'Active',
        });
      }
    }

    return Array.from(map.values());
  }
}
