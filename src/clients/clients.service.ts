import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ClientQueryDto,
  CreateClientDto,
  UpdateClientDto,
} from './dto/client.dto';

@Injectable()
export class ClientsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string, query: ClientQueryDto) {
    const isNewOnly = query.newOnly === true;
    const page = isNewOnly ? 1 : (query.page ?? 1);
    const limit = isNewOnly ? undefined : (query.limit ?? 50);
    const skip = limit !== undefined ? (page - 1) * limit : undefined;

    const where: Prisma.ClientWhereInput = {
      companyId,
      ...(query.status && query.status !== 'ALL' ? { status: query.status } : {}),
      ...(isNewOnly ? { enquiries: { none: {} } } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { code: { contains: query.search, mode: 'insensitive' } },
              { contactPerson: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.client.findMany({
        where,
        ...(skip !== undefined ? { skip } : {}),
        ...(limit !== undefined ? { take: limit } : {}),
        include: {
          relationshipManager: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          _count: { select: { projects: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.client.count({ where }),
    ]);

    const clientIds = items.map((c) => c.id);
    const [projectStats, invoices] = clientIds.length
      ? await Promise.all([
          this.prisma.project.groupBy({
            by: ['clientId'],
            where: { companyId, clientId: { in: clientIds } },
            _count: { _all: true },
            _sum: { projectValue: true },
          }),
          this.prisma.clientInvoice.findMany({
            where: {
              companyId,
              clientId: { in: clientIds },
              status: { notIn: ['Cancelled', 'Draft'] },
            },
            select: {
              clientId: true,
              totalAmount: true,
              payments: { select: { amountReceived: true } },
            },
          }),
        ])
      : [[], []];

    const projectMap = new Map(
      projectStats
        .filter((p) => p.clientId !== null)
        .map((p) => [
          p.clientId as string,
          {
            totalProjects: p._count._all,
            businessValue: Number(p._sum.projectValue ?? 0),
          },
        ]),
    );

    const outstandingMap = new Map<string, number>();
    for (const inv of invoices) {
      const paid = inv.payments.reduce((s, p) => s + Number(p.amountReceived ?? 0), 0);
      const due = Math.max(0, Number(inv.totalAmount ?? 0) - paid);
      outstandingMap.set(inv.clientId, (outstandingMap.get(inv.clientId) ?? 0) + due);
    }

    const enrichedItems = items.map((c) => {
      const pStat = projectMap.get(c.id);
      return {
        ...c,
        totalProjects: pStat?.totalProjects ?? c._count.projects ?? 0,
        businessValue: pStat?.businessValue ?? 0,
        outstanding: outstandingMap.get(c.id) ?? 0,
      };
    });

    const effectiveLimit = limit ?? Math.max(total, 1);
    return {
      items: enrichedItems,
      meta: { total, page, limit: effectiveLimit, totalPages: Math.ceil(total / effectiveLimit) },
    };
  }

  async getStats(companyId: string) {
    const nowIst = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    const monthStart = new Date(`${nowIst}-01T00:00:00+05:30`);

    const [total, active, inactive, newThisMonth] = await Promise.all([
      this.prisma.client.count({ where: { companyId } }),
      this.prisma.client.count({ where: { companyId, status: 'Active' } }),
      this.prisma.client.count({ where: { companyId, status: 'Inactive' } }),
      this.prisma.client.count({
        where: { companyId, createdAt: { gte: monthStart } },
      }),
    ]);

    return { total, active, inactive, newThisMonth };
  }

  async findOne(companyId: string, id: string) {
    const client = await this.prisma.client.findFirst({
      where: { id, companyId },
      include: {
        relationshipManager: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        projects: true,
      },
    });
    if (!client) throw new NotFoundException('Client not found');
    return client;
  }

  async create(companyId: string, dto: CreateClientDto) {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtext(${companyId}))
          `;

          const lastClient = await tx.client.findFirst({
            where: { companyId, code: { startsWith: 'CL-' } },
            orderBy: { code: 'desc' },
            select: { code: true },
          });

          const lastNum = lastClient?.code
            ? parseInt(lastClient.code.replace('CL-', ''), 10) || 0
            : 0;
          const nextCode = `CL-${String(lastNum + 1).padStart(4, '0')}`;

          return tx.client.create({
            data: {
              companyId,
              code: nextCode,
              name: dto.name.trim(),
              contactPerson: dto.contactPerson,
              email: dto.email,
              phone: dto.phone,
              gstNumber: dto.gstNumber,
              panNumber: dto.panNumber,
              category: dto.category,
              address: dto.address,
              city: dto.city,
              state: dto.state,
              country: dto.country ?? 'India',
              pincode: dto.pincode,
              status: dto.status ?? 'Active',
              isActive: (dto.status ?? 'Active') === 'Active',
            },
            include: {
              relationshipManager: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
              _count: { select: { projects: true } },
            },
          });
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002' &&
          attempt < maxAttempts
        ) {
          continue;
        }
        throw error;
      }
    }
  }

  async update(companyId: string, id: string, dto: UpdateClientDto) {
    const existing = await this.prisma.client.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Client not found');

    return this.prisma.client.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.contactPerson !== undefined ? { contactPerson: dto.contactPerson } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.gstNumber !== undefined ? { gstNumber: dto.gstNumber } : {}),
        ...(dto.panNumber !== undefined ? { panNumber: dto.panNumber } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.state !== undefined ? { state: dto.state } : {}),
        ...(dto.country !== undefined ? { country: dto.country } : {}),
        ...(dto.pincode !== undefined ? { pincode: dto.pincode } : {}),
        ...(dto.status !== undefined
          ? { status: dto.status, isActive: dto.status === 'Active' }
          : {}),
      },
      include: {
        relationshipManager: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        _count: { select: { projects: true } },
      },
    });
  }

  async updateStatus(companyId: string, id: string, status: string) {
    const existing = await this.prisma.client.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Client not found');

    return this.prisma.client.update({
      where: { id },
      data: { status, isActive: status === 'Active' },
    });
  }

  async archive(companyId: string, id: string) {
    const existing = await this.prisma.client.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Client not found');

    return this.prisma.client.update({
      where: { id },
      data: { isActive: false, status: 'Inactive' },
    });
  }
}
