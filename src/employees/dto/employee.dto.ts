import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { EmploymentType } from '@prisma/client';
import { MODULE_KEYS } from '../../common/constants/modules';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';

export class CreateEmployeeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeCode?: string;

  @ApiProperty()
  @IsString()
  firstName!: string;

  @ApiProperty()
  @IsString()
  lastName!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d{10}$/, { message: 'Phone number must be 10 digits' })
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  designationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  joiningDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  relievingDate?: string | null;

  @ApiPropertyOptional({ enum: EmploymentType })
  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  basicSalary?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  teamAssignment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  jobRole?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() dob?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() gender?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() personalEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() emergencyContactName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() emergencyContactRelation?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^\d{10}$/, { message: 'Emergency contact must be 10 digits' }) emergencyContact?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() currentAddress?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() permanentAddress?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() jobLevel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() previousCompany?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() previousDesignation?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() probationStartDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() probationEndDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() confirmationDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() noticePeriod?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() technicalRole?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true }) primarySkills?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true }) secondarySkills?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true }) programmingLanguages?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true }) frameworks?: string[];
  @ApiPropertyOptional() @IsOptional() @IsNumber() expYears?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() expMonths?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() totalExperience?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assignedProject?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() projectRole?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() annualCtc?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() hra?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() specialAllowance?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() otherAllowances?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() professionalTax?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() accountHolderName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() bankName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^\d{9,18}$/, { message: 'Account number must be 9 to 18 digits' }) accountNumber?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'Invalid IFSC code (e.g. HDFC0001234)' })
  ifscCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() systemRole?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsIn(MODULE_KEYS, { each: true }) modulePermissions?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() department?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() designation?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() accountStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() password?: string;
}

export class UpdateEmployeeDto extends CreateEmployeeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class EmployeeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  department?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branch?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  role?: string;
}

export class CreateDepartmentDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}
