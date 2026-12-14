import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class ModulePermissionDto {
  @ApiProperty()
  @IsString()
  moduleKey!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  moduleName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  view?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  create?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  edit?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  delete?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  approve?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  export?: boolean;
}

export class CreateRoleDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ type: [ModulePermissionDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ModulePermissionDto)
  permissions?: ModulePermissionDto[];
}

export class UpdateRoleDto extends CreateRoleDto {}
