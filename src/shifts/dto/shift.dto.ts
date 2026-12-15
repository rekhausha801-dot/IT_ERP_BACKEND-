import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateShiftDto {
  @ApiProperty()
  @IsString()
  shiftName!: string;

  @ApiProperty()
  @IsString()
  shiftCode!: string;

  @ApiProperty({ example: '09:00' })
  @IsString()
  startTime!: string;

  @ApiProperty({ example: '18:00' })
  @IsString()
  endTime!: string;

  @ApiPropertyOptional({ default: 60 })
  @IsOptional()
  @IsInt()
  breakDuration?: number;

  @ApiPropertyOptional({ default: 15 })
  @IsOptional()
  @IsInt()
  gracePeriod?: number;

  @ApiPropertyOptional({ default: 8 })
  @IsOptional()
  @IsNumber()
  workingHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string;
}

export class UpdateShiftDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  shiftName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  startTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  endTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  breakDuration?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  gracePeriod?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  workingHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AssignEmployeeShiftDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiProperty()
  @IsString()
  shiftId!: string;

  @ApiProperty({ example: '2026-12-15' })
  @IsString()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  effectiveTo?: string;
}
