import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BranchQueryDto, CreateBranchDto, UpdateBranchDto } from './dto/branch.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(companyId: string) {
    const [totalBranches, activeBranches, inactiveBranches, headOfficeBranch] =
      await Promise.all([
        this.prisma.branch.count({ where: { companyId } }),
        this.prisma.branch.count({ where: { companyId, status: 'Active' } }),
        this.prisma.branch.count({ where: { companyId, status: 'Inactive' } }),
        this.prisma.branch.findFirst({
          where: { companyId, branchType: 'Head Office' },
          select: { name: true },
        }),
      ]);

    return {
      totalBranches,
      activeBranches,
      inactiveBranches,
      headOffice: headOfficeBranch?.name ?? 'N/A',
    };
  }

  async findAll(companyId: string, query: BranchQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.BranchWhereInput = {
      companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.location
        ? { location: { contains: query.location, mode: 'insensitive' } }
        : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { code: { contains: query.search, mode: 'insensitive' } },
              { location: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [branches, total] = await Promise.all([
      this.prisma.branch.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.branch.count({ where }),
    ]);

    return {
      data: branches.map((b) => this.mapBranch(b)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(companyId: string, id: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found');
    }
    return this.mapBranch(branch);
  }

  async create(companyId: string, dto: CreateBranchDto) {
    const code =
      dto.branchCode ?? `BR-${Math.floor(1000 + Math.random() * 9000)}`;
    const branch = await this.prisma.branch.create({
      data: {
        companyId,
        code,
        name: dto.branchName,
        branchType: dto.branchType ?? 'Regional',
        location: dto.location,
        address: dto.address,
        phone: dto.contactNumber,
        email: dto.email,
        managerName: dto.branchManagerName,
        status: dto.status ?? 'Active',
        isActive: (dto.status ?? 'Active') === 'Active',
      },
    });
    return this.mapBranch(branch);
  }

  async update(companyId: string, id: string, dto: UpdateBranchDto) {
    const existing = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Branch not found');
    }

    const branch = await this.prisma.branch.update({
      where: { id },
      data: {
        ...(dto.branchName !== undefined ? { name: dto.branchName } : {}),
        ...(dto.branchType !== undefined ? { branchType: dto.branchType } : {}),
        ...(dto.location !== undefined ? { location: dto.location } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.contactNumber !== undefined ? { phone: dto.contactNumber } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.branchManagerName !== undefined
          ? { managerName: dto.branchManagerName }
          : {}),
        ...(dto.status !== undefined
          ? { status: dto.status, isActive: dto.status === 'Active' }
          : {}),
      },
    });
    return this.mapBranch(branch);
  }

  async remove(companyId: string, id: string) {
    const existing = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Branch not found');
    }
    await this.prisma.branch.delete({ where: { id } });
    return { message: 'Branch deleted successfully' };
  }

  private mapBranch(b: {
    id: string;
    code: string;
    name: string;
    branchType: string | null;
    managerName: string | null;
    managerId: string | null;
    location: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    status: string;
    createdAt: Date;
  }) {
    return {
      id: b.id,
      code: b.code,
      name: b.name,
      branchType: b.branchType ?? 'Regional',
      manager: b.managerName ?? '',
      managerId: b.managerId ?? undefined,
      location: b.location,
      address: b.address ?? undefined,
      phone: b.phone ?? '',
      email: b.email ?? '',
      status: b.status as 'Active' | 'Inactive',
      createdOn: b.createdAt.toISOString().split('T')[0],
    };
  }
}
