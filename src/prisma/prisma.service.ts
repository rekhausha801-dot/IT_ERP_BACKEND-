import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private keepAliveTimer: NodeJS.Timeout | null = null;

  async onModuleInit(): Promise<void> {
    await this.$connect();
    // Keep Aiven PostgreSQL pooled connections from going idle and closing (P1017)
    this.keepAliveTimer = setInterval(() => {
      this.$queryRaw`SELECT 1`.catch(() => {
        this.$connect().catch(() => {});
      });
    }, 45_000);
    this.keepAliveTimer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    await this.$disconnect();
  }
}

