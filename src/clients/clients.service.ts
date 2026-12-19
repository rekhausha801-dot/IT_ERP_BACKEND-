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
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.ClientWhereInput = {
      companyId,
      ...(query.status && query.status !== 'ALL' ? { status: query.status } : {}),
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
        skip,
        take: limit,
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

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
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
    if (dto.relationshipManagerId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.relationshipManagerId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException(
          'Relationship manager not found or inactive in your company',
        );
      }
    }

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
              relationshipManagerId: dto.relationshipManagerId ?? null,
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

    if (dto.relationshipManagerId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.relationshipManagerId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException(
          'Relationship manager not found or inactive in your company',
        );
      }
    }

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
        ...(dto.relationshipManagerId !== undefined
          ? { relationshipManagerId: dto.relationshipManagerId }
          : {}),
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
