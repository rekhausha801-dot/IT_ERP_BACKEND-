import { Module } from '@nestjs/common';
import { PermissionGuard } from './guards/permission.guard';
import { RolesGuard } from './guards/roles.guard';
import { RolesController } from './roles/roles.controller';
import { RolesService } from './roles/roles.service';

@Module({
  controllers: [RolesController],
  providers: [RolesService, RolesGuard, PermissionGuard],
  exports: [RolesService, RolesGuard, PermissionGuard],
})
export class RbacModule {}
