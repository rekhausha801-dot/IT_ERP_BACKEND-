import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ResourceAllocationsController } from './resource-allocations.controller';
import { ResourceAllocationsService } from './resource-allocations.service';

@Module({
  imports: [PrismaModule],
  controllers: [ResourceAllocationsController],
  providers: [ResourceAllocationsService],
})
export class ResourceAllocationsModule {}
