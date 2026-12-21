import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EnquiryStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateEnquiryDto,
  EnquiryQueryDto,
  UpdateEnquiryDto,
} from './dto/enquiry.dto';

@Injectable()
export class EnquiriesService {
























  
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string, query: EnquiryQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.EnquiryWhereInput = {
      companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { prospectName: { contains: query.search, mode: 'insensitive' } },
              { subject: { contains: query.search, mode: 'insensitive' } },
              { code: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.enquiry.findMany({
        where,
        skip,
        take: limit,
        include: {
          client: { select: { id: true, code: true, name: true } },
          assignedEmployee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          convertedProject: { select: { id: true, code: true, name: true, status: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.enquiry.count({ where }),
    ]);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(companyId: string, id: string) {
    const enquiry = await this.prisma.enquiry.findFirst({
      where: { id, companyId },
      include: {
        client: { select: { id: true, code: true, name: true } },
        assignedEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        convertedProject: { select: { id: true, code: true, name: true, status: true } },
      },
    });
    if (!enquiry) throw new NotFoundException('Enquiry not found');
    return enquiry;
  }

  async create(companyId: string, dto: CreateEnquiryDto) {
    if (dto.clientId) {
      const client = await this.prisma.client.findFirst({
        where: { id: dto.clientId, companyId },
      });
      if (!client) throw new BadRequestException('Invalid clientId for your company');
    }

    if (dto.assignedEmployeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.assignedEmployeeId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException('Assigned employee not found or inactive in your company');
      }
    }

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtext(${companyId}))
          `;

          const lastEnquiry = await tx.enquiry.findFirst({
            where: { companyId, code: { startsWith: 'ENQ-' } },
            orderBy: { code: 'desc' },
            select: { code: true },
          });

          const lastNum = lastEnquiry?.code
            ? parseInt(lastEnquiry.code.replace('ENQ-', ''), 10) || 0
            : 0;
          const nextCode = `ENQ-${String(lastNum + 1).padStart(4, '0')}`;

          return tx.enquiry.create({
            data: {
              companyId,
              code: nextCode,
              clientId: dto.clientId ?? null,
              prospectName: dto.prospectName.trim(),
              email: dto.email,
              phone: dto.phone,
              subject: dto.subject.trim(),
              requirements: dto.requirements,
              source: dto.source,
              assignedEmployeeId: dto.assignedEmployeeId ?? null,
              followUpDate: (() => {
                if (!dto.followUpDate) return null;
                const d = new Date(dto.followUpDate);
                return Number.isNaN(d.getTime()) ? null : d;
              })(),
              status: EnquiryStatus.NEW,
            },
            include: {
              client: { select: { id: true, code: true, name: true } },
              assignedEmployee: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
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

  async update(companyId: string, id: string, dto: UpdateEnquiryDto) {
    await this.findOne(companyId, id);

    if (dto.clientId) {
      const client = await this.prisma.client.findFirst({
        where: { id: dto.clientId, companyId },
      });
      if (!client) throw new BadRequestException('Invalid clientId for your company');
    }

    if (dto.assignedEmployeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.assignedEmployeeId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException('Assigned employee not found or inactive in your company');
      }
    }

    return this.prisma.enquiry.update({
      where: { id },
      data: {
        ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
        ...(dto.prospectName !== undefined ? { prospectName: dto.prospectName.trim() } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.subject !== undefined ? { subject: dto.subject.trim() } : {}),
        ...(dto.requirements !== undefined ? { requirements: dto.requirements } : {}),
        ...(dto.source !== undefined ? { source: dto.source } : {}),
        ...(dto.assignedEmployeeId !== undefined
          ? { assignedEmployeeId: dto.assignedEmployeeId }
          : {}),
        ...(dto.followUpDate !== undefined
          ? {
              followUpDate: (() => {
                if (!dto.followUpDate) return null;
                const d = new Date(dto.followUpDate);
                return Number.isNaN(d.getTime()) ? null : d;
              })(),
            }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
      include: {
        client: { select: { id: true, code: true, name: true } },
        assignedEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        convertedProject: { select: { id: true, code: true, name: true, status: true } },
      },
    });
  }

  async updateStatus(companyId: string, id: string, status: EnquiryStatus) {
    const existing = await this.findOne(companyId, id);
    if (status === EnquiryStatus.CONVERTED && !existing.convertedProjectId && existing.clientId) {
      return this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`;
        const lastProject = await tx.project.findFirst({
          where: { companyId, code: { startsWith: 'PRJ-' } },
          orderBy: { code: 'desc' },
          select: { code: true },
        });
        const lastNum = lastProject?.code
          ? Number.parseInt(lastProject.code.replace('PRJ-', ''), 10) || 0
          : 0;
        const nextCode = `PRJ-${String(lastNum + 1).padStart(4, '0')}`;
        const createdProject = await tx.project.create({
          data: {
            companyId,
            code: nextCode,
            name: existing.subject,
            clientId: existing.clientId!,
            description: existing.requirements,
            status: 'Active',
            priority: 'Medium',
            paymentStatus: 'Pending',
          },
        });
        return tx.enquiry.update({
          where: { id },
          data: { status: EnquiryStatus.CONVERTED, convertedProjectId: createdProject.id },
        });
      });
    }
    return this.prisma.enquiry.update({
      where: { id },
      data: { status },
    });
  }

  async assignEmployee(
    companyId: string,
    id: string,
    assignedEmployeeId: string,
  ) {
    await this.findOne(companyId, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id: assignedEmployeeId, companyId, isActive: true },
    });
    if (!emp) {
      throw new BadRequestException('Assigned employee not found or inactive in your company');
    }
    return this.prisma.enquiry.update({
      where: { id },
      data: { assignedEmployeeId },
      include: {
        assignedEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
  }

  async convertToProject(companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM "public"."enquiries"
        WHERE id = ${id}
          AND "companyId" = ${companyId}
        FOR UPDATE
      `;

      if (!rows.length) {
        throw new NotFoundException('Enquiry not found');
      }

      const enquiry = await tx.enquiry.findFirst({
        where: { id, companyId },
        include: { convertedProject: true },
      });

      if (!enquiry) {
        throw new NotFoundException('Enquiry not found');
      }

      if (enquiry.convertedProjectId && enquiry.convertedProject) {
        return {
          alreadyConverted: true,
          project: enquiry.convertedProject,
          enquiry,
        };
      }

      if (enquiry.status === EnquiryStatus.IN_PROGRESS) {
        return {
          alreadyConverted: true,
          project: null,
          enquiry,
        };
      }

      const updatedEnquiry = await tx.enquiry.update({
        where: { id },
        data: {
          status: EnquiryStatus.IN_PROGRESS,
        },
        include: {
          client: { select: { id: true, code: true, name: true } },
          convertedProject: true,
        },
      });

      return {
        alreadyConverted: false,
        project: null,
        enquiry: updatedEnquiry,
      };
    });
  }
}
