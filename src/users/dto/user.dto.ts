import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'Arun Kumar' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: 'arun@company.com' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  password!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  roleId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({ enum: ['Active', 'Suspended', 'Inactive'], default: 'Active' })
  @IsOptional()
  @IsIn(['Active', 'Suspended', 'Inactive'])
  status?: 'Active' | 'Suspended' | 'Inactive';
}

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'Arun Kumar' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: 'arun@company.com' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  roleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string | null;

  @ApiPropertyOptional({ enum: ['Active', 'Suspended', 'Inactive'] })
  @IsOptional()
  @IsIn(['Active', 'Suspended', 'Inactive'])
  status?: 'Active' | 'Suspended' | 'Inactive';
}

export class UpdateUserStatusDto {
  @ApiProperty({ enum: ['Active', 'Suspended', 'Inactive'] })
  @IsIn(['Active', 'Suspended', 'Inactive'])
  status!: 'Active' | 'Suspended' | 'Inactive';
}

export class AssignUserRoleDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  roleId!: string;
}

export class ResetUserPasswordDto {
  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  newPassword!: string;
}
