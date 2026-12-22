import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ClientReportsController } from './client-reports.controller';
import { ClientReportsService } from './client-reports.service';

@Module({
  imports: [PrismaModule],
  controllers: [ClientReportsController],
  providers: [ClientReportsService],
})
export class ClientReportsModule {}
