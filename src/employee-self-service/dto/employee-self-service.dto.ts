import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class ApplyLeaveDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  leaveType!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  durationType?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  startDate!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  endDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  days?: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  emergencyContact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  documentRef?: string;
}

export class RejectLeaveDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class AssignLeaveQuotaDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  employeeIds!: string[];

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  year!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  leaveType!: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  assignedDays!: number;
}

export class QuotaItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  leaveType!: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  assignedDays!: number;
}

export class AssignEmployeeQuotasDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  year!: number;

  @ApiProperty({ type: [QuotaItemDto] })
  @IsArray()
  quotas!: QuotaItemDto[];
}

export class CreateHolidayDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  date!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdateHolidayDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

export class PublishHolidaysDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  holidayIds!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  recalculateExisting?: boolean;
}
