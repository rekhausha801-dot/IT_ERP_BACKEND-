import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class QueryAssetsDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @IsOptional()
  @IsDateString()
  toDate?: string;
}

export class CreateHardwareAssetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  serialNumber?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  location!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  assetType!: string;

  @IsDateString()
  purchaseDate!: string;

  @IsOptional()
  @IsDateString()
  warrantyEndDate?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  assetValue!: number;

  @IsOptional()
  @IsIn(['In Stock', 'Assigned', 'Under Repair', 'Retired'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateHardwareAssetDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  serialNumber?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  location?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  assetType?: string;

  @IsOptional()
  @IsDateString()
  purchaseDate?: string;

  @IsOptional()
  @IsDateString()
  warrantyEndDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  assetValue?: number;

  @IsOptional()
  @IsIn(['In Stock', 'Assigned', 'Under Repair', 'Retired'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateSoftwareLicenseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  vendor!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  licenseType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  owner?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seatCount?: number;

  @IsDateString()
  startDate!: string;

  @IsDateString()
  renewalDate!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  annualCost!: number;

  @IsOptional()
  @IsIn(['Active', 'Renewal Due', 'Expired', 'Retired'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateSoftwareLicenseDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  vendor?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  licenseType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  owner?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seatCount?: number;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  renewalDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  annualCost?: number;

  @IsOptional()
  @IsIn(['Active', 'Renewal Due', 'Expired', 'Retired'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateAssetAssignmentDto {
  @IsUUID()
  assetId!: string;

  @IsUUID()
  employeeId!: string;

  @IsDateString()
  assignedDate!: string;

  @IsOptional()
  @IsDateString()
  expectedReturnDate?: string;

  @IsOptional()
  @IsIn(['Active', 'Pending Handover'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateAssetAssignmentDto {
  @IsOptional()
  @IsDateString()
  expectedReturnDate?: string;

  @IsOptional()
  @IsDateString()
  returnedDate?: string;

  @IsOptional()
  @IsIn(['Active', 'Returned', 'Pending Handover'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateAssetMaintenanceDto {
  @IsUUID()
  assetId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  vendor!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  serviceType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  owner?: string;

  @IsDateString()
  serviceDate!: string;

  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  repairCost!: number;

  @IsOptional()
  @IsIn(['Scheduled', 'In Progress', 'Completed', 'Cancelled'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateAssetMaintenanceDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  vendor?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  serviceType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  owner?: string;

  @IsOptional()
  @IsDateString()
  serviceDate?: string;

  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  repairCost?: number;

  @IsOptional()
  @IsIn(['Scheduled', 'In Progress', 'Completed', 'Cancelled'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
