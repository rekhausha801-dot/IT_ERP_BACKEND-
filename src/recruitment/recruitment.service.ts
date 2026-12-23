import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCandidateDto, UpdateCandidateDto } from './dto/recruitment.dto';

@Injectable()
export class RecruitmentService {
  constructor(private readonly prisma: PrismaService) {}

  async listCandidates(companyId: string) {
    return (this.prisma as any).candidate.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createCandidate(companyId: string, dto: CreateCandidateDto) {
    const email = dto.email.trim().toLowerCase();
    const position = dto.position.trim();

    const existing = await (this.prisma as any).candidate.findUnique({
      where: {
        companyId_email_position: { companyId, email, position },
      },
    });
    if (existing) {
      throw new ConflictException(
        `Candidate with email ${email} is already enrolled for ${position}`,
      );
    }

    return (this.prisma as any).candidate.create({
      data: {
        companyId,
        name: dto.name.trim(),
        position,
        department: dto.department.trim(),
        experience: Number(dto.experience || 0),
        expectedCtc: Number(dto.expectedCtc || 0),
        phone: dto.phone.trim(),
        email,
        stage: dto.stage || 'Applied',
        rating: dto.rating !== undefined && dto.rating !== null ? Number(dto.rating) : null,
      },
    });
  }

  async updateCandidate(companyId: string, id: string, dto: UpdateCandidateDto) {
    const existing = await (this.prisma as any).candidate.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Candidate not found');
    }

    return (this.prisma as any).candidate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.position !== undefined ? { position: dto.position.trim() } : {}),
        ...(dto.department !== undefined ? { department: dto.department.trim() } : {}),
        ...(dto.experience !== undefined ? { experience: Number(dto.experience) } : {}),
        ...(dto.expectedCtc !== undefined ? { expectedCtc: Number(dto.expectedCtc) } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone.trim() } : {}),
        ...(dto.email !== undefined ? { email: dto.email.trim().toLowerCase() } : {}),
        ...(dto.stage !== undefined ? { stage: dto.stage } : {}),
        ...(dto.rating !== undefined ? { rating: dto.rating === null ? null : Number(dto.rating) } : {}),
      },
    });
  }

  async deleteCandidate(companyId: string, id: string) {
    const existing = await (this.prisma as any).candidate.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Candidate not found');
    }
    await (this.prisma as any).candidate.delete({ where: { id } });
    return { deleted: true };
  }

  async onboardCandidate(companyId: string, id: string) {
    const candidate = await (this.prisma as any).candidate.findFirst({
      where: { id, companyId },
    });
    if (!candidate) {
      throw new NotFoundException('Candidate not found');
    }
    if (candidate.stage === 'Onboarded' || candidate.employeeId) {
      throw new BadRequestException('Candidate is already onboarded');
    }

    const parts = String(candidate.name || '').trim().split(/\s+/);
    const firstName = parts[0] || 'Employee';
    const lastName = parts.slice(1).join(' ') || '';

    const count = await this.prisma.employee.count({ where: { companyId } });
    const employeeCode = `EMP-${String(count + 1).padStart(3, '0')}`;

    const dept = await this.prisma.department.findFirst({
      where: { companyId, name: candidate.department },
      select: { id: true },
    });

    return this.prisma.$transaction(async (tx) => {
      const emp = await tx.employee.create({
        data: {
          companyId,
          employeeCode,
          firstName,
          lastName,
          email: candidate.email,
          phone: candidate.phone,
          isActive: true,
          ...(dept ? { departmentId: dept.id } : {}),
        },
      });

      const updated = await (tx as any).candidate.update({
        where: { id: candidate.id },
        data: {
          stage: 'Onboarded',
          employeeId: emp.id,
        },
      });

      return { candidate: updated, employee: emp };
    });
  }
}
