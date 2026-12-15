import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssignEmployeeShiftDto,
  CreateShiftDto,
  UpdateShiftDto,
} from './dto/shift.dto';

@Injectable()
export class ShiftsService {
  constructor(private readonly prisma: PrismaService) {}

  createShift(companyId: string, dto: CreateShiftDto) {
    return this.prisma.shift.create({
      data: {
        companyId,
        branchId: dto.branchId,
        shiftName: dto.shiftName,
        shiftCode: dto.shiftCode,
        startTime: dto.startTime,
        endTime: dto.endTime,
        breakDuration: dto.breakDuration ?? 60,
        gracePeriod: dto.gracePeriod ?? 15,
        workingHours: dto.workingHours ?? 8,
      },
    });
  }

  findAllShifts(companyId: string) {
    return this.prisma.shift.findMany({
      where: { companyId },
      include: { branch: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOneShift(companyId: string, id: string) {
    const shift = await this.prisma.shift.findFirst({ where: { id, companyId } });
    if (!shift) throw new NotFoundException('Shift not found');
    return shift;
  }

  async updateShift(companyId: string, id: string, dto: UpdateShiftDto) {
    await this.findOneShift(companyId, id);
    return this.prisma.shift.update({ where: { id }, data: dto });
  }

  async deleteShift(companyId: string, id: string) {
    await this.findOneShift(companyId, id);
    await this.prisma.shift.delete({ where: { id } });
    return { message: 'Shift deleted successfully' };
  }

  assignShift(companyId: string, dto: AssignEmployeeShiftDto) {
    return this.prisma.employeeShift.create({
      data: {
        companyId,
        employeeId: dto.employeeId,
        shiftId: dto.shiftId,
        effectiveFrom: new Date(`${dto.effectiveFrom}T00:00:00.000Z`),
        effectiveTo: dto.effectiveTo
          ? new Date(`${dto.effectiveTo}T00:00:00.000Z`)
          : null,
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        shift: true,
      },
    });
  }

  findAllEmployeeShifts(companyId: string, employeeId?: string) {
    return this.prisma.employeeShift.findMany({
      where: { companyId, ...(employeeId ? { employeeId } : {}) },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        shift: true,
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  async updateEmployeeShift(
    companyId: string,
    id: string,
    dto: Partial<AssignEmployeeShiftDto>,
  ) {
    const existing = await this.prisma.employeeShift.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Employee shift assignment not found');
    return this.prisma.employeeShift.update({
      where: { id },
      data: {
        ...(dto.shiftId ? { shiftId: dto.shiftId } : {}),
        ...(dto.effectiveFrom
          ? { effectiveFrom: new Date(`${dto.effectiveFrom}T00:00:00.000Z`) }
          : {}),
        ...(dto.effectiveTo !== undefined
          ? {
              effectiveTo: dto.effectiveTo
                ? new Date(`${dto.effectiveTo}T00:00:00.000Z`)
                : null,
            }
          : {}),
      },
    });
  }
}
