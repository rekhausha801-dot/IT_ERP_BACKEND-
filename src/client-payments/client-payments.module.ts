import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ClientPaymentsController } from './client-payments.controller';
import { ClientPaymentsService } from './client-payments.service';

@Module({
  imports: [PrismaModule],
  controllers: [ClientPaymentsController],
  providers: [ClientPaymentsService],
})
export class ClientPaymentsModule {}
