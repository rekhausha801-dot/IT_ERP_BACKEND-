import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ProjectDashboardController } from './project-dashboard.controller';
import { ProjectDashboardService } from './project-dashboard.service';

@Module({
  imports: [PrismaModule],
  controllers: [ProjectDashboardController],
  providers: [ProjectDashboardService],
  exports: [ProjectDashboardService],
})
export class ProjectDashboardModule {}
