import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ClientInvoicesController } from './client-invoices.controller';
import { ClientInvoicesService } from './client-invoices.service';

@Module({
  imports: [PrismaModule],
  controllers: [ClientInvoicesController],
  providers: [ClientInvoicesService],
})
export class ClientInvoicesModule {}
