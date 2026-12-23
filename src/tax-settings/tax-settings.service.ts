import { Injectable } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertTaxSettingsDto } from './dto/tax-settings.dto';

const DEFAULT_TAX_SETTINGS = {
  gstRate: 18,
  pfRate: 12,
  esiThreshold: 21000,
  ptDefault: 200,
  tdsRate: 10,
};

@Injectable()
export class TaxSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  async get(companyId: string) {
    const existing = await this.prisma.taxSettings.findUnique({
      where: { companyId },
    });

    if (!existing) {
      return {
        companyId,
        ...DEFAULT_TAX_SETTINGS,
      };
    }

    return {
      id: existing.id,
      companyId: existing.companyId,
      gstRate: Number(existing.gstRate),
      pfRate: Number(existing.pfRate),
      esiThreshold: Number(existing.esiThreshold),
      ptDefault: Number(existing.ptDefault),
      tdsRate: Number(existing.tdsRate),
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
    };
  }

  async upsert(companyId: string, dto: UpsertTaxSettingsDto, actor?: AuthenticatedUser, ipAddress?: string | null) {
    const saved = await this.prisma.taxSettings.upsert({
      where: { companyId },
      create: {
        companyId,
        gstRate: dto.gstRate,
        pfRate: dto.pfRate,
        esiThreshold: dto.esiThreshold,
        ptDefault: dto.ptDefault,
        tdsRate: dto.tdsRate,
      },
      update: {
        gstRate: dto.gstRate,
        pfRate: dto.pfRate,
        esiThreshold: dto.esiThreshold,
        ptDefault: dto.ptDefault,
        tdsRate: dto.tdsRate,
      },
    });

    await this.auditLogsService.log({
      companyId,
      userId: actor?.id ?? null,
      actorName: actor?.email ?? 'System',
      action: 'TAX_SETTINGS_UPDATED',
      module: 'Tax Settings',
      recordId: saved.id,
      details: `Updated tax settings (GST ${Number(saved.gstRate)}%, PF ${Number(saved.pfRate)}%, TDS ${Number(saved.tdsRate)}%)`,
      ipAddress,
    });

    return {
      id: saved.id,
      companyId: saved.companyId,
      gstRate: Number(saved.gstRate),
      pfRate: Number(saved.pfRate),
      esiThreshold: Number(saved.esiThreshold),
      ptDefault: Number(saved.ptDefault),
      tdsRate: Number(saved.tdsRate),
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };
  }
}
