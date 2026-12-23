import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ClientRequirementsController } from './client-requirements.controller';
import { ClientRequirementsService } from './client-requirements.service';

@Module({
  imports: [PrismaModule],
  controllers: [ClientRequirementsController],
  providers: [ClientRequirementsService],
})
export class ClientRequirementsModule {}
