import { SetMetadata } from '@nestjs/common';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

export interface RequiredPermissionMetadata {
  moduleKey: string;
  action: PermissionAction;
}

export const REQUIRE_PERMISSION_KEY = 'require_permission';
export const RequirePermission = (moduleKey: string, action: PermissionAction) =>
  SetMetadata(REQUIRE_PERMISSION_KEY, { moduleKey, action } satisfies RequiredPermissionMetadata);
