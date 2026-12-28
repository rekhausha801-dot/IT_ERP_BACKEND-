import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertPaymentSettingsDto } from './dto/payment-settings.dto';

@Injectable()
export class PaymentSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  private getEncryptionKey(): Buffer {
    const rawKey = this.configService.get<string>('PAYMENT_ENCRYPTION_KEY')?.trim();
    if (!rawKey) {
      throw new InternalServerErrorException('PAYMENT_ENCRYPTION_KEY is not configured');
    }
    return createHash('sha256').update(rawKey).digest();
  }

  private encryptAccountNumber(accountNumber: string): string {
    const key = this.getEncryptionKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(accountNumber, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  private decryptAndMask(encrypted: string): string {
    const key = this.getEncryptionKey();
    const parts = encrypted.split(':');
    if (parts.length !== 3) {
      return '';
    }
    try {
      const iv = Buffer.from(parts[0], 'hex');
      const authTag = Buffer.from(parts[1], 'hex');
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(parts[2], 'hex')),
        decipher.final(),
      ]).toString('utf8');
      return decrypted ? `****${decrypted.slice(-4)}` : '';
    } catch {
      // Key rotated or ciphertext unreadable with current key; force re-entry on next save
      return '';
    }
  }

  private mapResponse(record: {
    id: string;
    companyId: string;
    bankName: string;
    accountName: string;
    accountNumberEncrypted: string;
    ifsc: string;
    upiId: string | null;
    paymentTermsDays: number;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: record.id,
      companyId: record.companyId,
      bankName: record.bankName,
      accountName: record.accountName,
      accountNumber: this.decryptAndMask(record.accountNumberEncrypted),
      ifsc: record.ifsc,
      upiId: record.upiId ?? '',
      paymentTermsDays: record.paymentTermsDays,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  async get(companyId: string) {
    this.getEncryptionKey();
    const existing = await this.prisma.paymentSettings.findUnique({
      where: { companyId },
    });

    if (!existing) {
      return {
        companyId,
        bankName: '',
        accountName: '',
        accountNumber: '',
        ifsc: '',
        upiId: '',
        paymentTermsDays: 30,
      };
    }

    return this.mapResponse(existing);
  }

  async upsert(companyId: string, dto: UpsertPaymentSettingsDto, actor?: AuthenticatedUser, ipAddress?: string | null) {
    this.getEncryptionKey();
    const existing = await this.prisma.paymentSettings.findUnique({
      where: { companyId },
    });

    const submittedAccount = dto.accountNumber?.trim() ?? '';
    let accountNumberEncrypted: string;

    if (!existing) {
      if (!submittedAccount || submittedAccount.includes('*')) {
        throw new BadRequestException('A valid bank account number is required');
      }
      if (!/^[0-9]{6,22}$/.test(submittedAccount)) {
        throw new BadRequestException('Account number must be 6 to 22 digits');
      }
      accountNumberEncrypted = this.encryptAccountNumber(submittedAccount);
    } else {
      const currentMask = this.decryptAndMask(existing.accountNumberEncrypted);
      if (currentMask && (!submittedAccount || submittedAccount === currentMask)) {
        accountNumberEncrypted = existing.accountNumberEncrypted;
      } else if (!submittedAccount || submittedAccount.includes('*')) {
        throw new BadRequestException('A valid bank account number is required');
      } else {
        if (!/^[0-9]{6,22}$/.test(submittedAccount)) {
          throw new BadRequestException('Account number must be 6 to 22 digits');
        }
        accountNumberEncrypted = this.encryptAccountNumber(submittedAccount);
      }
    }

    const saved = await this.prisma.paymentSettings.upsert({
      where: { companyId },
      create: {
        companyId,
        bankName: dto.bankName.trim(),
        accountName: dto.accountName.trim(),
        accountNumberEncrypted,
        ifsc: dto.ifsc.trim().toUpperCase(),
        upiId: dto.upiId?.trim() || null,
        paymentTermsDays: dto.paymentTermsDays,
      },
      update: {
        bankName: dto.bankName.trim(),
        accountName: dto.accountName.trim(),
        accountNumberEncrypted,
        ifsc: dto.ifsc.trim().toUpperCase(),
        upiId: dto.upiId?.trim() || null,
        paymentTermsDays: dto.paymentTermsDays,
      },
    });

    const mapped = this.mapResponse(saved);
    await this.auditLogsService.log({
      companyId,
      userId: actor?.id ?? null,
      actorName: actor?.email ?? 'System',
      action: 'PAYMENT_SETTINGS_UPDATED',
      module: 'Payment Settings',
      recordId: saved.id,
      details: `Updated payment settings (${mapped.bankName}, account ${mapped.accountNumber}, IFSC ${mapped.ifsc}, terms ${mapped.paymentTermsDays}d)`,
      ipAddress,
    });
    return mapped;
  }
}
