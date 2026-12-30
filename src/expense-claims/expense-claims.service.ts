import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { ExpenseClaimStatus, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateExpenseClaimDto,
  RejectExpenseClaimDto,
} from './dto/expense-claim.dto';

export type ExpenseUiStatus =
  | 'Pending Approval'
  | 'Approved'
  | 'Reimbursed'
  | 'Rejected';

const ELEVATED_ROLES = new Set([
  'SUPER_ADMIN',
  'ADMIN',
  'COMPANY_ADMIN',
  'FINANCE',
  'HR_MANAGER',
]);

function normalizeRole(role?: string | null): string {
  return String(role || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

function getKolkataTodayString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function mapStatusToUi(status: ExpenseClaimStatus): ExpenseUiStatus {
  switch (status) {
    case 'APPROVED':
      return 'Approved';
    case 'REIMBURSED':
      return 'Reimbursed';
    case 'REJECTED':
      return 'Rejected';
    case 'PENDING':
    default:
      return 'Pending Approval';
  }
}

@Injectable()
export class ExpenseClaimsService {
  constructor(private readonly prisma: PrismaService) {}

  private mapClaim(row: any, currentUserId: string) {
    const isSelf =
      row.createdByUserId === currentUserId ||
      row.employee?.userId === currentUserId;

    return {
      id: row.id,
      claimId: row.claimCode,
      employeeId: row.employeeId,
      empName: row.employee
        ? `${row.employee.firstName} ${row.employee.lastName}`.trim()
        : '—',
      title: row.title,
      category: row.category,
      amount: Number(row.amount),
      date: row.expenseDate.toISOString().slice(0, 10),
      receiptNumber: row.receiptNumber ?? '',
      billFileName: row.billFileName ?? null,
      hasBill: Boolean(row.billFilePath),
      remarks: row.remarks ?? '',
      status: mapStatusToUi(row.status),
      rawStatus: row.status,
      rejectionReason: row.rejectionReason ?? '',
      createdByUserId: row.createdByUserId,
      isSelf,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async findAll(user: AuthenticatedUser) {
    const role = normalizeRole(user.roleName);
    const isElevated = ELEVATED_ROLES.has(role);

    const where: Prisma.ExpenseClaimWhereInput = {
      companyId: user.companyId,
      ...(isElevated
        ? {}
        : {
            OR: [
              { createdByUserId: user.id },
              { employee: { userId: user.id } },
            ],
          }),
    };

    const [rows, employees] = await Promise.all([
      this.prisma.expenseClaim.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              userId: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
      }),
      this.prisma.employee.findMany({
        where: {
          companyId: user.companyId,
          isActive: true,
          ...(isElevated ? {} : { userId: user.id }),
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          userId: true,
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
    ]);

    const items = rows.map((r) => this.mapClaim(r, user.id));
    const currentMonth = getKolkataTodayString().slice(0, 7);

    const summary = items.reduce(
      (acc, item) => {
        if (item.date.startsWith(currentMonth)) {
          acc.totalClaimsMtd += item.amount;
        }
        if (item.rawStatus === 'PENDING') acc.pendingCount += 1;
        else if (item.rawStatus === 'APPROVED') acc.approvedCount += 1;
        else if (item.rawStatus === 'REIMBURSED') {
          acc.reimbursedAmount += item.amount;
        }
        return acc;
      },
      {
        totalClaimsMtd: 0,
        pendingCount: 0,
        approvedCount: 0,
        reimbursedAmount: 0,
      },
    );

    return {
      items,
      summary: {
        totalClaimsMtd: Number(summary.totalClaimsMtd.toFixed(2)),
        pendingCount: summary.pendingCount,
        approvedCount: summary.approvedCount,
        reimbursedAmount: Number(summary.reimbursedAmount.toFixed(2)),
      },
      employees: employees.map((e) => ({
        id: e.id,
        name: `${e.firstName} ${e.lastName}`.trim(),
        isSelf: e.userId === user.id,
      })),
    };
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateExpenseClaimDto,
    file?: {
      originalname: string;
      mimetype: string;
      size: number;
      path: string;
    },
  ) {
    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be greater than 0');
    }
    const receiptNumber = dto.receiptNumber?.trim() || '';
    if (!file && !receiptNumber) {
      throw new BadRequestException('Bill attachment or bill number is required');
    }

    const role = normalizeRole(user.roleName);
    const isElevated = ELEVATED_ROLES.has(role);

    let employee = null as {
      id: string;
      firstName: string;
      lastName: string;
      userId: string | null;
    } | null;

    if (isElevated && dto.employeeId) {
      employee = await this.prisma.employee.findFirst({
        where: {
          id: dto.employeeId,
          companyId: user.companyId,
          isActive: true,
        },
        select: { id: true, firstName: true, lastName: true, userId: true },
      });
      if (!employee) {
        throw new NotFoundException('Active employee not found in this company');
      }
    } else {
      employee = await this.prisma.employee.findFirst({
        where: {
          userId: user.id,
          companyId: user.companyId,
          isActive: true,
        },
        select: { id: true, firstName: true, lastName: true, userId: true },
      });
      if (!employee) {
        throw new BadRequestException(
          isElevated
            ? 'Please select an employee for this expense claim (your account has no linked employee profile)'
            : 'No active employee profile is linked to your account',
        );
      }
    }

    const todayStr = getKolkataTodayString();
    const expenseDateStr = dto.expenseDate
      ? dto.expenseDate.slice(0, 10)
      : todayStr;
    if (expenseDateStr > todayStr) {
      throw new BadRequestException('Expense date cannot be in the future');
    }
    const expenseDate = new Date(`${expenseDateStr}T00:00:00.000Z`);
    if (Number.isNaN(expenseDate.getTime())) {
      throw new BadRequestException('Invalid expense date');
    }

    const title = (dto.title || dto.category).trim();
    const maxAttempts = 3;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const createdMapped = await this.prisma.$transaction(async (tx) => {
          const existingCodes = await tx.expenseClaim.findMany({
            where: {
              companyId: user.companyId,
              claimCode: { startsWith: 'EXP-' },
            },
            select: { claimCode: true },
          });

          let maxSeq = 800;
          for (const row of existingCodes) {
            const m = /^EXP-(\d+)$/.exec(row.claimCode);
            if (m) {
              const num = Number(m[1]);
              if (num > maxSeq) maxSeq = num;
            }
          }
          const claimCode = `EXP-${maxSeq + 1}`;

          const created = await tx.expenseClaim.create({
            data: {
              companyId: user.companyId,
              employeeId: employee.id,
              claimCode,
              title,
              category: dto.category.trim(),
              amount,
              expenseDate,
              receiptNumber: receiptNumber || null,
              billFileName: file?.originalname ?? null,
              billFilePath: file?.path ?? null,
              billMimeType: file?.mimetype ?? null,
              billFileSize: file?.size ?? null,
              remarks: dto.remarks?.trim() || null,
              status: 'PENDING',
              createdByUserId: user.id,
            },
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  userId: true,
                },
              },
            },
          });

          return this.mapClaim(created, user.id);
        });

        await this.notifyFinanceUsers({
          companyId: user.companyId,
          excludeUserId: user.id,
          title: `New Expense Claim (${createdMapped.claimId})`,
          message: `${createdMapped.empName} submitted a ${createdMapped.category} claim (₹${Number(createdMapped.amount).toLocaleString('en-IN')}).`,
          type: 'EXPENSE_CLAIM_SUBMITTED',
        });

        return createdMapped;
      } catch (err: any) {
        if (err?.code === 'P2002' && attempt < maxAttempts - 1) {
          continue;
        }
        throw err;
      }
    }

    throw new BadRequestException('Failed to generate unique expense claim code');
  }

  private async notifyFinanceUsers(params: {
    companyId: string;
    excludeUserId?: string;
    title: string;
    message: string;
    type: string;
  }) {
    try {
      const financeUsers = await this.prisma.user.findMany({
        where: {
          companyId: params.companyId,
          isActive: true,
          ...(params.excludeUserId ? { id: { not: params.excludeUserId } } : {}),
          role: {
            isActive: true,
            name: { equals: 'FINANCE', mode: 'insensitive' },
          },
        },
        select: { id: true },
      });

      if (financeUsers.length > 0) {
        await this.prisma.notification.createMany({
          data: financeUsers.map((fu) => ({
            companyId: params.companyId,
            userId: fu.id,
            title: params.title,
            message: params.message,
            type: params.type,
            link: '/app/finance/expenses',
          })),
        });
      }
    } catch {
      // Never block expense claim save or approval if notification write fails
    }
  }

  private async findClaimOrThrow(companyId: string, id: string) {
    const claim = await this.prisma.expenseClaim.findFirst({
      where: { id, companyId },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, userId: true },
        },
      },
    });
    if (!claim) {
      throw new NotFoundException('Expense claim not found');
    }
    return claim;
  }

  private isOwnOrCreated(claim: any, userId: string): boolean {
    return (
      claim.createdByUserId === userId || claim.employee?.userId === userId
    );
  }

  async approve(user: AuthenticatedUser, id: string) {
    const claim = await this.findClaimOrThrow(user.companyId, id);
    if (this.isOwnOrCreated(claim, user.id)) {
      throw new ForbiddenException(
        'You cannot approve a claim that is your own or that you created',
      );
    }

    const updated = await this.prisma.expenseClaim.updateMany({
      where: {
        id,
        companyId: user.companyId,
        status: 'PENDING',
      },
      data: {
        status: 'APPROVED',
        approvedByUserId: user.id,
        approvedAt: new Date(),
      },
    });

    if (updated.count === 0) {
      throw new BadRequestException(
        'Only pending expense claims can be approved',
      );
    }

    const refreshed = await this.findClaimOrThrow(user.companyId, id);

    const empName = refreshed.employee
      ? `${refreshed.employee.firstName} ${refreshed.employee.lastName}`.trim()
      : 'Employee';
    const amountText = `₹${Number(refreshed.amount).toLocaleString('en-IN')}`;
    await this.notifyFinanceUsers({
      companyId: user.companyId,
      title: `Expense Claim Ready to Pay (${refreshed.claimCode})`,
      message: `${empName}'s ${refreshed.category} claim (${amountText}) was approved and is ready for payout.`,
      type: 'EXPENSE_CLAIM_APPROVED',
    });

    return this.mapClaim(refreshed, user.id);
  }

  async reject(
    user: AuthenticatedUser,
    id: string,
    dto: RejectExpenseClaimDto,
  ) {
    const reason = dto.rejectionReason?.trim();
    if (!reason) {
      throw new BadRequestException('Rejection reason is required');
    }

    const claim = await this.findClaimOrThrow(user.companyId, id);
    if (this.isOwnOrCreated(claim, user.id)) {
      throw new ForbiddenException(
        'You cannot reject a claim that is your own or that you created',
      );
    }

    const updated = await this.prisma.expenseClaim.updateMany({
      where: {
        id,
        companyId: user.companyId,
        status: 'PENDING',
      },
      data: {
        status: 'REJECTED',
        rejectedByUserId: user.id,
        rejectedAt: new Date(),
        rejectionReason: reason,
      },
    });

    if (updated.count === 0) {
      throw new BadRequestException(
        'Only pending expense claims can be rejected',
      );
    }

    const refreshed = await this.findClaimOrThrow(user.companyId, id);
    return this.mapClaim(refreshed, user.id);
  }

  async markPaid(user: AuthenticatedUser, id: string) {
    const claim = await this.findClaimOrThrow(user.companyId, id);
    if (this.isOwnOrCreated(claim, user.id)) {
      throw new ForbiddenException(
        'You cannot mark your own expense claim as paid',
      );
    }

    const updated = await this.prisma.expenseClaim.updateMany({
      where: {
        id,
        companyId: user.companyId,
        status: 'APPROVED',
      },
      data: {
        status: 'REIMBURSED',
        paidByUserId: user.id,
        paidAt: new Date(),
      },
    });

    if (updated.count === 0) {
      throw new BadRequestException(
        'Only approved expense claims can be marked as paid',
      );
    }

    const refreshed = await this.findClaimOrThrow(user.companyId, id);
    return this.mapClaim(refreshed, user.id);
  }

  async getBillFile(user: AuthenticatedUser, id: string) {
    const claim = await this.findClaimOrThrow(user.companyId, id);
    const role = normalizeRole(user.roleName);
    const isElevated = ELEVATED_ROLES.has(role);
    if (!isElevated && !this.isOwnOrCreated(claim, user.id)) {
      throw new ForbiddenException('You can only view bills for your own claims');
    }
    if (!claim.billFilePath || !fs.existsSync(claim.billFilePath)) {
      throw new NotFoundException('Bill attachment not found');
    }
    return {
      filePath: path.resolve(claim.billFilePath),
      fileName: claim.billFileName || 'expense-bill',
    };
  }
}
