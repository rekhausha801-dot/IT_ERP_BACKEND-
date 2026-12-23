import { Injectable } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertNotificationSettingsDto } from './dto/notification-settings.dto';

const DEFAULT_NOTIFICATION_SETTINGS = {
  emailAlerts: true,
  inAppAlerts: true,
  overduePayments: true,
  leaveApprovals: true,
  contractRenewals: true,
};

@Injectable()
export class NotificationSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  async get(companyId: string) {
    const existing = await this.prisma.notificationSettings.findUnique({
      where: { companyId },
    });

    if (!existing) {
      return {
        companyId,
        ...DEFAULT_NOTIFICATION_SETTINGS,
      };
    }

    return existing;
  }

  async upsert(companyId: string, dto: UpsertNotificationSettingsDto, actor?: AuthenticatedUser, ipAddress?: string | null) {
    const saved = await this.prisma.notificationSettings.upsert({
      where: { companyId },
      create: {
        companyId,
        emailAlerts: dto.emailAlerts,
        inAppAlerts: dto.inAppAlerts,
        overduePayments: dto.overduePayments,
        leaveApprovals: dto.leaveApprovals,
        contractRenewals: dto.contractRenewals,
      },
      update: {
        emailAlerts: dto.emailAlerts,
        inAppAlerts: dto.inAppAlerts,
        overduePayments: dto.overduePayments,
        leaveApprovals: dto.leaveApprovals,
        contractRenewals: dto.contractRenewals,
      },
    });

    await this.auditLogsService.log({
      companyId,
      userId: actor?.id ?? null,
      actorName: actor?.email ?? 'System',
      action: 'NOTIFICATION_SETTINGS_UPDATED',
      module: 'Notification Settings',
      recordId: saved.id,
      details: `Updated notification preferences (email: ${saved.emailAlerts}, inApp: ${saved.inAppAlerts}, overdue: ${saved.overduePayments}, leaves: ${saved.leaveApprovals}, contracts: ${saved.contractRenewals})`,
      ipAddress,
    });

    return saved;
  }
}
