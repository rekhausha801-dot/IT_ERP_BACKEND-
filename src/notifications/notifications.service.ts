import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyNotifications(user: any) {
    return this.prisma.notification.findMany({
      where: { companyId: user.companyId, userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
  }

  async createForUser(params: {
    companyId: string;
    userId: string;
    title: string;
    message: string;
    type: string;
    link?: string | null;
  }) {
    return this.prisma.notification.create({
      data: {
        companyId: params.companyId,
        userId: params.userId,
        title: params.title,
        message: params.message,
        type: params.type,
        link: params.link ?? null,
      },
    });
  }

  async markAsRead(user: any, id: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id, companyId: user.companyId, userId: user.id },
    });
    if (!existing) {
      throw new NotFoundException('Notification not found');
    }
    return this.prisma.notification.update({
      where: { id },
      data: { isRead: true },
    });
  }
}
