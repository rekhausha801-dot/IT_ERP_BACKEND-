import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateClientRequirementDto,
  UpdateClientRequirementDto,
} from './dto/client-requirement.dto';

@Injectable()
export class ClientRequirementsService {
  constructor(private readonly prisma: PrismaService) {}

  private mapRequirement(row: any) {
    return {
      id: row.id,
      requirementId: row.requirementCode,
      clientId: row.clientId,
      enquiryId: row.enquiryId ?? null,
      title: row.title,
      description: row.description,
      priority: row.priority,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async findAll(companyId: string, clientId?: string) {
    const rows = await this.prisma.clientRequirement.findMany({
      where: {
        companyId,
        ...(clientId ? { clientId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapRequirement(r));
  }

  async create(companyId: string, dto: CreateClientRequirementDto) {
    const client = await this.prisma.client.findFirst({
      where: { id: dto.clientId, companyId },
      select: { id: true },
    });
    if (!client) {
      throw new NotFoundException('Client not found in this company');
    }

    if (dto.enquiryId) {
      const enquiry = await this.prisma.enquiry.findFirst({
        where: { id: dto.enquiryId, companyId },
        select: { id: true, clientId: true },
      });
      if (!enquiry) {
        throw new NotFoundException('Enquiry not found in this company');
      }
      if (enquiry.clientId && enquiry.clientId !== dto.clientId) {
        throw new BadRequestException(
          'Enquiry does not belong to the selected client',
        );
      }
    }

    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const count = await this.prisma.clientRequirement.count({
          where: { companyId },
        });
        const requirementCode = `REQ-${String(count + 1 + attempt).padStart(4, '0')}`;

        const created = await this.prisma.clientRequirement.create({
          data: {
            requirementCode,
            companyId,
            clientId: dto.clientId,
            enquiryId: dto.enquiryId ?? null,
            title: dto.title,
            description: dto.description,
            priority: dto.priority ?? 'Medium',
            status: dto.status ?? 'Open',
          },
        });
        return this.mapRequirement(created);
      } catch (err: any) {
        if (err?.code === 'P2002' && attempt < maxAttempts - 1) {
          continue;
        }
        throw err;
      }
    }
  }

  async update(companyId: string, id: string, dto: UpdateClientRequirementDto) {
    const existing = await this.prisma.clientRequirement.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Client requirement not found');
    }

    const updated = await this.prisma.clientRequirement.update({
      where: { id },
      data: {
        title: dto.title ?? existing.title,
        description: dto.description ?? existing.description,
        priority: dto.priority ?? existing.priority,
        status: dto.status ?? existing.status,
      },
    });
    return this.mapRequirement(updated);
  }

  async remove(companyId: string, id: string) {
    const existing = await this.prisma.clientRequirement.findFirst({
      where: { id, companyId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Client requirement not found');
    }
    await this.prisma.clientRequirement.delete({ where: { id } });
    return { id, deleted: true };
  }
}
