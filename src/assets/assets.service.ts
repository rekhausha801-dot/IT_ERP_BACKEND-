import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAssetAssignmentDto,
  CreateAssetMaintenanceDto,
  CreateHardwareAssetDto,
  CreateSoftwareLicenseDto,
  QueryAssetsDto,
  UpdateAssetAssignmentDto,
  UpdateAssetMaintenanceDto,
  UpdateHardwareAssetDto,
  UpdateSoftwareLicenseDto,
} from './dto/assets.dto';

function toUtcDate(dateStr?: string | null): Date | null {
  if (!dateStr) return null;
  return new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
}

function getTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService) {}

  private async nextSequentialCode(
    existingCodes: string[],
    prefix: string,
    attemptOffset = 0,
  ): Promise<string> {
    let maxSeq = 0;
    const re = new RegExp(`^${prefix}-(\\d+)$`);
    for (const c of existingCodes) {
      const m = re.exec(c);
      if (m) {
        const n = Number(m[1]);
        if (n > maxSeq) maxSeq = n;
      }
    }
    return `${prefix}-${String(maxSeq + 1 + attemptOffset).padStart(4, '0')}`;
  }

  private filterByDateAndSearch<T extends { date: string; searchText: string; status: string }>(
    rows: T[],
    query: QueryAssetsDto,
  ): T[] {
    const q = query.search?.trim().toLowerCase() ?? '';
    const status = query.status?.trim() ?? '';
    const fromDate = query.fromDate?.slice(0, 10) ?? '';
    const toDate = query.toDate?.slice(0, 10) ?? '';

    return rows.filter((r) => {
      if (status && status !== 'all' && r.status !== status) return false;
      if (fromDate && r.date < fromDate) return false;
      if (toDate && r.date > toDate) return false;
      if (q && !r.searchText.includes(q)) return false;
      return true;
    });
  }

  // ==================== HARDWARE ASSETS ====================
  private mapHardware(row: any) {
    const activeAssign = (row.assignments ?? []).find(
      (a: any) => a.returnedDate === null,
    );
    const ownerName = activeAssign?.employee
      ? [activeAssign.employee.firstName, activeAssign.employee.lastName]
          .filter(Boolean)
          .join(' ')
          .trim() || 'Unassigned'
      : 'Unassigned';

    return {
      id: row.id,
      code: row.assetCode,
      title: row.title,
      serialNumber: row.serialNumber ?? '',
      party: row.location,
      category: row.assetType,
      owner: ownerName,
      assignedEmployeeId: activeAssign?.employeeId ?? null,
      date: row.purchaseDate.toISOString().slice(0, 10),
      dueDate: row.warrantyEndDate
        ? row.warrantyEndDate.toISOString().slice(0, 10)
        : '',
      amountOrHours: Number(row.assetValue ?? 0),
      status: row.status,
      retiredAt: row.retiredAt ? row.retiredAt.toISOString() : null,
      notes: row.notes ?? '',
    };
  }

  async listHardware(companyId: string, query: QueryAssetsDto) {
    const rows = await this.prisma.hardwareAsset.findMany({
      where: { companyId },
      include: {
        assignments: {
          where: { returnedDate: null },
          include: {
            employee: { select: { firstName: true, lastName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const mapped = rows.map((r) => {
      const item = this.mapHardware(r);
      return {
        ...item,
        searchText: [
          item.code,
          item.title,
          item.serialNumber,
          item.party,
          item.category,
          item.owner,
        ]
          .join(' ')
          .toLowerCase(),
      };
    });

    const items = this.filterByDateAndSearch(mapped, query).map(
      ({ searchText: _, ...rest }) => rest,
    );

    const summary = {
      totalRecords: items.length,
      healthyCount: items.filter(
        (i) => i.status === 'In Stock' || i.status === 'Assigned',
      ).length,
      attentionCount: items.filter((i) => i.status === 'Under Repair').length,
      totalValue: Number(
        items
          .filter((i) => i.status !== 'Retired')
          .reduce((s, i) => s + i.amountOrHours, 0)
          .toFixed(2),
      ),
    };

    return { items, summary };
  }

  async previewNextHardwareCode(companyId: string): Promise<{ code: string }> {
    const existingCodes = await this.prisma.hardwareAsset.findMany({
      where: { companyId, assetCode: { startsWith: 'HW-' } },
      select: { assetCode: true },
    });
    const code = await this.nextSequentialCode(
      existingCodes.map((e) => e.assetCode),
      'HW',
      0,
    );
    return { code };
  }

  async createHardware(companyId: string, dto: CreateHardwareAssetDto) {
    const serialNumber = dto.serialNumber?.trim() || null;
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const existingCodes = await tx.hardwareAsset.findMany({
            where: { companyId, assetCode: { startsWith: 'HW-' } },
            select: { assetCode: true },
          });
          const assetCode = await this.nextSequentialCode(
            existingCodes.map((e) => e.assetCode),
            'HW',
            attempt,
          );
          const created = await tx.hardwareAsset.create({
            data: {
              assetCode,
              companyId,
              title: dto.title.trim(),
              serialNumber,
              location: dto.location.trim(),
              assetType: dto.assetType.trim(),
              purchaseDate: toUtcDate(dto.purchaseDate)!,
              warrantyEndDate: toUtcDate(dto.warrantyEndDate),
              assetValue: Number(dto.assetValue ?? 0),
              status: dto.status ?? 'In Stock',
              notes: dto.notes?.trim() || null,
            },
            include: {
              assignments: {
                where: { returnedDate: null },
                include: {
                  employee: { select: { firstName: true, lastName: true } },
                },
              },
            },
          });
          return this.mapHardware(created);
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          const target = Array.isArray(err?.meta?.target)
            ? err.meta.target.join(',')
            : String(err?.meta?.target ?? '');
          if (target.includes('serialNumber')) {
            throw new ConflictException(
              'An asset with this serial number already exists in your company',
            );
          }
          if (attempt < maxAttempts - 1) continue;
        }
        throw err;
      }
    }
  }

  async updateHardware(
    companyId: string,
    id: string,
    dto: UpdateHardwareAssetDto,
  ) {
    const existing = await this.prisma.hardwareAsset.findFirst({
      where: { id, companyId },
      include: {
        assignments: { where: { returnedDate: null }, select: { id: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Hardware asset not found');
    }
    if (dto.status === 'Retired' && existing.assignments.length > 0) {
      throw new BadRequestException(
        'Cannot retire an asset that is currently assigned. Mark it returned first.',
      );
    }
    try {
      const updated = await this.prisma.hardwareAsset.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.serialNumber !== undefined
            ? { serialNumber: dto.serialNumber.trim() || null }
            : {}),
          ...(dto.location !== undefined ? { location: dto.location.trim() } : {}),
          ...(dto.assetType !== undefined
            ? { assetType: dto.assetType.trim() }
            : {}),
          ...(dto.purchaseDate !== undefined
            ? { purchaseDate: toUtcDate(dto.purchaseDate)! }
            : {}),
          ...(dto.warrantyEndDate !== undefined
            ? { warrantyEndDate: toUtcDate(dto.warrantyEndDate) }
            : {}),
          ...(dto.assetValue !== undefined
            ? { assetValue: Number(dto.assetValue) }
            : {}),
          ...(dto.status !== undefined
            ? {
                status: dto.status,
                retiredAt: dto.status === 'Retired' ? new Date() : null,
              }
            : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        },
        include: {
          assignments: {
            where: { returnedDate: null },
            include: {
              employee: { select: { firstName: true, lastName: true } },
            },
          },
        },
      });
      return this.mapHardware(updated);
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new ConflictException(
          'An asset with this serial number already exists in your company',
        );
      }
      throw err;
    }
  }

  async retireHardware(companyId: string, id: string) {
    const existing = await this.prisma.hardwareAsset.findFirst({
      where: { id, companyId },
      include: {
        assignments: { where: { returnedDate: null }, select: { id: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Hardware asset not found');
    }
    if (existing.assignments.length > 0) {
      throw new BadRequestException(
        'Cannot retire an asset that is currently assigned. Mark it returned first.',
      );
    }
    const updated = await this.prisma.hardwareAsset.update({
      where: { id },
      data: { status: 'Retired', retiredAt: new Date() },
      include: {
        assignments: {
          where: { returnedDate: null },
          include: {
            employee: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });
    return this.mapHardware(updated);
  }

  // ==================== SOFTWARE LICENSES ====================
  private mapSoftware(row: any) {
    return {
      id: row.id,
      code: row.licenseCode,
      title: row.title,
      party: row.vendor,
      category: row.licenseType,
      owner: row.owner ?? '—',
      seatCount: row.seatCount,
      date: row.startDate.toISOString().slice(0, 10),
      dueDate: row.renewalDate.toISOString().slice(0, 10),
      amountOrHours: Number(row.annualCost ?? 0),
      status: row.status,
      retiredAt: row.retiredAt ? row.retiredAt.toISOString() : null,
      notes: row.notes ?? '',
    };
  }

  async listSoftware(companyId: string, query: QueryAssetsDto) {
    const rows = await this.prisma.softwareLicense.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
    });

    const mapped = rows.map((r) => {
      const item = this.mapSoftware(r);
      return {
        ...item,
        searchText: [item.code, item.title, item.party, item.category, item.owner]
          .join(' ')
          .toLowerCase(),
      };
    });

    const items = this.filterByDateAndSearch(mapped, query).map(
      ({ searchText: _, ...rest }) => rest,
    );

    const summary = {
      totalRecords: items.length,
      healthyCount: items.filter((i) => i.status === 'Active').length,
      attentionCount: items.filter(
        (i) => i.status === 'Renewal Due' || i.status === 'Expired',
      ).length,
      totalValue: Number(
        items
          .filter((i) => i.status !== 'Retired')
          .reduce((s, i) => s + i.amountOrHours, 0)
          .toFixed(2),
      ),
    };

    return { items, summary };
  }

  async findOneSoftware(companyId: string, id: string) {
    const row = await this.prisma.softwareLicense.findFirst({
      where: { id, companyId },
    });
    if (!row) {
      throw new NotFoundException('Software license not found');
    }
    return this.mapSoftware(row);
  }

  async createSoftware(companyId: string, dto: CreateSoftwareLicenseDto) {
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const existingCodes = await tx.softwareLicense.findMany({
            where: { companyId, licenseCode: { startsWith: 'SW-' } },
            select: { licenseCode: true },
          });
          const licenseCode = await this.nextSequentialCode(
            existingCodes.map((e) => e.licenseCode),
            'SW',
            attempt,
          );
          const created = await tx.softwareLicense.create({
            data: {
              licenseCode,
              companyId,
              title: dto.title.trim(),
              vendor: dto.vendor.trim(),
              licenseType: dto.licenseType.trim(),
              owner: dto.owner?.trim() || null,
              seatCount: dto.seatCount ?? 1,
              startDate: toUtcDate(dto.startDate)!,
              renewalDate: toUtcDate(dto.renewalDate)!,
              annualCost: Number(dto.annualCost ?? 0),
              status: dto.status ?? 'Active',
              notes: dto.notes?.trim() || null,
            },
          });
          return this.mapSoftware(created);
        });
      } catch (err: any) {
        if (err?.code === 'P2002' && attempt < maxAttempts - 1) continue;
        throw err;
      }
    }
  }

  async updateSoftware(
    companyId: string,
    id: string,
    dto: UpdateSoftwareLicenseDto,
  ) {
    const existing = await this.prisma.softwareLicense.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Software license not found');
    }
    const updated = await this.prisma.softwareLicense.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.vendor !== undefined ? { vendor: dto.vendor.trim() } : {}),
        ...(dto.licenseType !== undefined
          ? { licenseType: dto.licenseType.trim() }
          : {}),
        ...(dto.owner !== undefined ? { owner: dto.owner.trim() || null } : {}),
        ...(dto.seatCount !== undefined ? { seatCount: dto.seatCount } : {}),
        ...(dto.startDate !== undefined
          ? { startDate: toUtcDate(dto.startDate)! }
          : {}),
        ...(dto.renewalDate !== undefined
          ? { renewalDate: toUtcDate(dto.renewalDate)! }
          : {}),
        ...(dto.annualCost !== undefined
          ? { annualCost: Number(dto.annualCost) }
          : {}),
        ...(dto.status !== undefined
          ? {
              status: dto.status,
              retiredAt: dto.status === 'Retired' ? new Date() : null,
            }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
      },
    });
    return this.mapSoftware(updated);
  }

  async retireSoftware(companyId: string, id: string) {
    const existing = await this.prisma.softwareLicense.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Software license not found');
    }
    const updated = await this.prisma.softwareLicense.update({
      where: { id },
      data: { status: 'Retired', retiredAt: new Date() },
    });
    return this.mapSoftware(updated);
  }

  // ==================== ASSET ASSIGNMENTS ====================
  private mapAssignment(row: any) {
    const empName = row.employee
      ? [row.employee.firstName, row.employee.lastName]
          .filter(Boolean)
          .join(' ')
          .trim()
      : '';
    const empLabel =
      [row.employee?.employeeCode, empName].filter(Boolean).join(' — ') || '—';
    return {
      id: row.id,
      code: row.assignmentCode,
      assetId: row.assetId,
      assetCode: row.asset?.assetCode ?? '—',
      assetTitle: row.asset?.title ?? '—',
      serialNumber: row.asset?.serialNumber ?? '—',
      assetCategory: row.asset?.assetType ?? 'Hardware',
      assetKind: 'Hardware' as const,
      warrantyEndDate: row.asset?.warrantyEndDate
        ? row.asset.warrantyEndDate.toISOString().slice(0, 10)
        : null,
      title: row.asset
        ? `${row.asset.assetCode} — ${row.asset.title}`
        : '—',
      employeeId: row.employeeId,
      party: empLabel,
      category: row.employee?.department?.name ?? '—',
      owner: row.assignedBy ?? 'IT Admin',
      date: row.assignedDate.toISOString().slice(0, 10),
      dueDate: row.expectedReturnDate
        ? row.expectedReturnDate.toISOString().slice(0, 10)
        : '',
      returnedDate: row.returnedDate
        ? row.returnedDate.toISOString().slice(0, 10)
        : null,
      amountOrHours: Number(row.asset?.assetValue ?? 0),
      status: row.status,
      notes: row.notes ?? '',
    };
  }

  async listAssignments(companyId: string, query: QueryAssetsDto) {
    const rows = await this.prisma.assetAssignment.findMany({
      where: { companyId },
      include: {
        asset: { select: { assetCode: true, title: true, assetValue: true } },
        employee: {
          select: {
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    const mapped = rows.map((r) => {
      const item = this.mapAssignment(r);
      return {
        ...item,
        searchText: [item.code, item.title, item.party, item.category, item.owner]
          .join(' ')
          .toLowerCase(),
      };
    });

    const items = this.filterByDateAndSearch(mapped, query).map(
      ({ searchText: _, ...rest }) => rest,
    );

    const summary = {
      totalRecords: items.length,
      healthyCount: items.filter(
        (i) => i.status === 'Active' || i.status === 'Returned',
      ).length,
      attentionCount: items.filter((i) => i.status === 'Pending Handover')
        .length,
      totalValue: Number(
        items
          .filter((i) => i.status !== 'Returned')
          .reduce((s, i) => s + i.amountOrHours, 0)
          .toFixed(2),
      ),
    };

    return { items, summary };
  }

  async listMyAssignments(companyId: string, userId: string) {
    const [rows, employee] = await Promise.all([
      this.prisma.assetAssignment.findMany({
        where: {
          companyId,
          employee: { userId },
        },
        include: {
          asset: {
            select: {
              assetCode: true,
              title: true,
              serialNumber: true,
              assetType: true,
              warrantyEndDate: true,
              assetValue: true,
            },
          },
          employee: {
            select: {
              employeeCode: true,
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.employee.findFirst({
        where: { companyId, userId },
        select: {
          id: true,
          employeeCode: true,
          email: true,
        },
      }),
    ]);

    const hardwareItems = rows.map((r) => this.mapAssignment(r));

    if (!employee) {
      return hardwareItems;
    }

    const ownerMatches = [employee.employeeCode, employee.email]
      .map((v) => v?.trim())
      .filter((v): v is string => Boolean(v));

    if (ownerMatches.length === 0) {
      return hardwareItems;
    }

    const softwareRows = await this.prisma.softwareLicense.findMany({
      where: {
        companyId,
        status: { not: 'Retired' },
        OR: ownerMatches.map((val) => ({
          owner: { equals: val, mode: 'insensitive' as const },
        })),
      },
      orderBy: { createdAt: 'desc' },
    });

    const softwareItems = softwareRows.map((sw) => ({
      ...this.mapSoftware(sw),
      assetCode: sw.licenseCode,
      assetTitle: sw.title,
      serialNumber: sw.licenseCode,
      assetCategory: sw.licenseType,
      assetKind: 'Software' as const,
      warrantyEndDate: sw.renewalDate.toISOString().slice(0, 10),
    }));

    return [...hardwareItems, ...softwareItems];
  }

  async createAssignment(
    companyId: string,
    assignedByLabel: string,
    dto: CreateAssetAssignmentDto,
  ) {
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const asset = await tx.hardwareAsset.findFirst({
            where: { id: dto.assetId, companyId },
          });
          if (!asset) {
            throw new NotFoundException('Hardware asset not found in your company');
          }
          if (asset.status === 'Retired' || asset.status === 'Under Repair') {
            throw new BadRequestException(
              `Cannot assign asset with status "${asset.status}"`,
            );
          }

          const employee = await tx.employee.findFirst({
            where: { id: dto.employeeId, companyId, isActive: true },
          });
          if (!employee) {
            throw new NotFoundException('Active employee not found in your company');
          }

          const activeExisting = await tx.assetAssignment.findFirst({
            where: { assetId: dto.assetId, returnedDate: null },
            select: { id: true },
          });
          if (activeExisting) {
            throw new ConflictException(
              'This asset is already assigned to an employee',
            );
          }

          const existingCodes = await tx.assetAssignment.findMany({
            where: { companyId, assignmentCode: { startsWith: 'ASN-' } },
            select: { assignmentCode: true },
          });
          const assignmentCode = await this.nextSequentialCode(
            existingCodes.map((e) => e.assignmentCode),
            'ASN',
            attempt,
          );

          const created = await tx.assetAssignment.create({
            data: {
              assignmentCode,
              companyId,
              assetId: dto.assetId,
              employeeId: dto.employeeId,
              assignedBy: assignedByLabel,
              assignedDate: toUtcDate(dto.assignedDate)!,
              expectedReturnDate: toUtcDate(dto.expectedReturnDate),
              returnedDate: null,
              status: dto.status ?? 'Active',
              notes: dto.notes?.trim() || null,
            },
            include: {
              asset: { select: { assetCode: true, title: true, assetValue: true } },
              employee: {
                select: {
                  employeeCode: true,
                  firstName: true,
                  lastName: true,
                  department: { select: { name: true } },
                },
              },
            },
          });

          await tx.hardwareAsset.update({
            where: { id: dto.assetId },
            data: { status: 'Assigned' },
          });

          return this.mapAssignment(created);
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          if (attempt < maxAttempts - 1) continue;
          throw new ConflictException(
            'This asset is already assigned to an employee',
          );
        }
        throw err;
      }
    }
  }

  async updateAssignment(
    companyId: string,
    id: string,
    dto: UpdateAssetAssignmentDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.assetAssignment.findFirst({
        where: { id, companyId },
        include: { asset: { select: { status: true } } },
      });
      if (!existing) {
        throw new NotFoundException('Asset assignment not found');
      }

      const isReturning =
        dto.status === 'Returned' || Boolean(dto.returnedDate);
      const nextStatus = isReturning
        ? 'Returned'
        : dto.status ?? existing.status;
      const nextReturnedDate = isReturning
        ? toUtcDate(dto.returnedDate ?? getTodayYmd())
        : existing.returnedDate;

      const updated = await tx.assetAssignment.update({
        where: { id },
        data: {
          ...(dto.expectedReturnDate !== undefined
            ? { expectedReturnDate: toUtcDate(dto.expectedReturnDate) }
            : {}),
          status: nextStatus,
          returnedDate: nextReturnedDate,
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        },
        include: {
          asset: { select: { assetCode: true, title: true, assetValue: true } },
          employee: {
            select: {
              employeeCode: true,
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
        },
      });

      if (isReturning && existing.asset?.status === 'Assigned') {
        await tx.hardwareAsset.update({
          where: { id: existing.assetId },
          data: { status: 'In Stock' },
        });
      }

      return this.mapAssignment(updated);
    });
  }

  // ==================== MAINTENANCE & WARRANTY ====================
  private mapMaintenance(row: any) {
    return {
      id: row.id,
      code: row.maintenanceCode,
      assetId: row.assetId,
      assetCode: row.asset?.assetCode ?? '—',
      title: row.asset
        ? `${row.asset.assetCode} — ${row.asset.title}`
        : '—',
      party: row.vendor,
      category: row.serviceType,
      owner: row.owner ?? '—',
      date: row.serviceDate.toISOString().slice(0, 10),
      dueDate: row.nextDueDate
        ? row.nextDueDate.toISOString().slice(0, 10)
        : '',
      amountOrHours: Number(row.repairCost ?? 0),
      status: row.status,
      notes: row.notes ?? '',
    };
  }

  async listMaintenance(companyId: string, query: QueryAssetsDto) {
    const rows = await this.prisma.assetMaintenance.findMany({
      where: { companyId },
      include: {
        asset: { select: { assetCode: true, title: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const mapped = rows.map((r) => {
      const item = this.mapMaintenance(r);
      return {
        ...item,
        searchText: [item.code, item.title, item.party, item.category, item.owner]
          .join(' ')
          .toLowerCase(),
      };
    });

    const items = this.filterByDateAndSearch(mapped, query).map(
      ({ searchText: _, ...rest }) => rest,
    );

    const todayPlus30Date = new Date(
      toUtcDate(getTodayYmd())!.getTime() + 30 * 86_400_000,
    );
    const todayPlus30 = todayPlus30Date.toISOString().slice(0, 10);

    const summary = {
      totalRecords: items.length,
      healthyCount: items.filter((i) => i.status === 'Completed').length,
      attentionCount: items.filter(
        (i) =>
          i.status !== 'Completed' &&
          i.status !== 'Cancelled' &&
          Boolean(i.dueDate) &&
          i.dueDate <= todayPlus30,
      ).length,
      totalValue: Number(
        items
          .filter((i) => i.status !== 'Cancelled')
          .reduce((s, i) => s + i.amountOrHours, 0)
          .toFixed(2),
      ),
    };

    return { items, summary };
  }

  async createMaintenance(companyId: string, dto: CreateAssetMaintenanceDto) {
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const asset = await tx.hardwareAsset.findFirst({
            where: { id: dto.assetId, companyId },
          });
          if (!asset) {
            throw new NotFoundException('Hardware asset not found in your company');
          }

          const existingCodes = await tx.assetMaintenance.findMany({
            where: { companyId, maintenanceCode: { startsWith: 'MNT-' } },
            select: { maintenanceCode: true },
          });
          const maintenanceCode = await this.nextSequentialCode(
            existingCodes.map((e) => e.maintenanceCode),
            'MNT',
            attempt,
          );

          const status = dto.status ?? 'Scheduled';
          const created = await tx.assetMaintenance.create({
            data: {
              maintenanceCode,
              companyId,
              assetId: dto.assetId,
              vendor: dto.vendor.trim(),
              serviceType: dto.serviceType.trim(),
              owner: dto.owner?.trim() || null,
              serviceDate: toUtcDate(dto.serviceDate)!,
              nextDueDate: toUtcDate(dto.nextDueDate),
              repairCost: Number(dto.repairCost ?? 0),
              status,
              notes: dto.notes?.trim() || null,
            },
            include: {
              asset: { select: { assetCode: true, title: true } },
            },
          });

          if (status === 'In Progress' && asset.status !== 'Retired') {
            await tx.hardwareAsset.update({
              where: { id: dto.assetId },
              data: { status: 'Under Repair' },
            });
          }

          return this.mapMaintenance(created);
        });
      } catch (err: any) {
        if (err?.code === 'P2002' && attempt < maxAttempts - 1) continue;
        throw err;
      }
    }
  }

  async updateMaintenance(
    companyId: string,
    id: string,
    dto: UpdateAssetMaintenanceDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.assetMaintenance.findFirst({
        where: { id, companyId },
        include: {
          asset: {
            select: {
              id: true,
              status: true,
              assignments: { where: { returnedDate: null }, select: { id: true } },
            },
          },
        },
      });
      if (!existing) {
        throw new NotFoundException('Maintenance record not found');
      }

      const nextStatus = dto.status ?? existing.status;
      const updated = await tx.assetMaintenance.update({
        where: { id },
        data: {
          ...(dto.vendor !== undefined ? { vendor: dto.vendor.trim() } : {}),
          ...(dto.serviceType !== undefined
            ? { serviceType: dto.serviceType.trim() }
            : {}),
          ...(dto.owner !== undefined ? { owner: dto.owner.trim() || null } : {}),
          ...(dto.serviceDate !== undefined
            ? { serviceDate: toUtcDate(dto.serviceDate)! }
            : {}),
          ...(dto.nextDueDate !== undefined
            ? { nextDueDate: toUtcDate(dto.nextDueDate) }
            : {}),
          ...(dto.repairCost !== undefined
            ? { repairCost: Number(dto.repairCost) }
            : {}),
          status: nextStatus,
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        },
        include: {
          asset: { select: { assetCode: true, title: true } },
        },
      });

      if (nextStatus === 'In Progress' && existing.asset?.status !== 'Retired') {
        await tx.hardwareAsset.update({
          where: { id: existing.assetId },
          data: { status: 'Under Repair' },
        });
      } else if (
        (nextStatus === 'Completed' || nextStatus === 'Cancelled') &&
        existing.asset?.status === 'Under Repair'
      ) {
        const hasActiveAssignment = (existing.asset.assignments ?? []).length > 0;
        await tx.hardwareAsset.update({
          where: { id: existing.assetId },
          data: { status: hasActiveAssignment ? 'Assigned' : 'In Stock' },
        });
      }

      return this.mapMaintenance(updated);
    });
  }
}
