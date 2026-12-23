import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';

export class CreateResourceAllocationDto {
  @IsUUID()
  employeeId!: string;

  @IsUUID()
  projectId!: string;

  @IsOptional()
  @IsString()
  milestoneName?: string;

  @IsString()
  @IsNotEmpty()
  assignedRole!: string;

  @IsOptional()
  @IsIn(['Full-time', 'Part-time', 'Temporary'])
  allocationType?: string;

  @IsInt()
  @Min(1)
  @Max(100)
  allocationPercentage!: number;

  @IsDateString()
  startDate!: string;

  @IsDateString()
  endDate!: string;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(16)
  hoursPerDay?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  hourlyCost?: number;
}

export class UpdateResourceAllocationDto extends PartialType(
  CreateResourceAllocationDto,
) {}
