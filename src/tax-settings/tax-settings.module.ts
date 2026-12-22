import { Module } from '@nestjs/common';
import { RbacModule } from '../rbac/rbac.module';
import { TaxSettingsController } from './tax-settings.controller';
import { TaxSettingsService } from './tax-settings.service';

@Module({
  imports: [RbacModule],
  controllers: [TaxSettingsController],
  providers: [TaxSettingsService],
  exports: [TaxSettingsService],
})
export class TaxSettingsModule {}
