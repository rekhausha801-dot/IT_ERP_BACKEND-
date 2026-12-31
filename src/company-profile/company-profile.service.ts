import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertCompanyProfileDto } from './dto/company-profile.dto';

@Injectable()
export class CompanyProfileService {
  constructor(private readonly prisma: PrismaService) {}

  resolveCompanyId(user: AuthenticatedUser, headerCompanyId?: string): string {
    const requested = headerCompanyId?.trim();
    if (requested && requested !== user.companyId) {
      throw new ForbiddenException('You do not have access to this company');
    }
    return user.companyId;
  }

  async getProfile(companyId: string) {
    try {
      return await this.prisma.companyProfile.findUnique({
        where: { companyId },
      });
    } catch {
      return null;
    }
  }

  async upsertProfile(companyId: string, dto: UpsertCompanyProfileDto) {
    const gstin = dto.gstin?.trim().toUpperCase() || null;
    const pan = dto.pan?.trim().toUpperCase() || null;

    if (gstin && pan && gstin.slice(2, 12) !== pan) {
      throw new BadRequestException('GSTIN characters 3–12 must match PAN');
    }

    const payload = {
      companyName: dto.companyName.trim(),
      legalName: dto.legalName.trim(),
      gstin,
      pan,
      email: dto.email.trim(),
      phone: dto.phone.trim(),
      website: dto.website?.trim() || null,
      address: dto.address.trim(),
      city: dto.city?.trim() || null,
      state: dto.state?.trim() || null,
      pincode: dto.pincode?.trim() || null,
    };

    return this.prisma.companyProfile.upsert({
      where: { companyId },
      create: {
        companyId,
        ...payload,
      } as any,
      update: payload as any,
    });
  }
}
