import { SetMetadata } from '@nestjs/common';
import { MODULE_KEYS } from '../constants/modules';

export type ModuleKey = (typeof MODULE_KEYS)[number];
export const REQUIRE_MODULE_KEY = 'require_module';
export const RequireModule = (moduleKey: ModuleKey) =>
  SetMetadata(REQUIRE_MODULE_KEY, moduleKey);
