import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Validate,
  ValidateIf,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'gstinMatchesPan', async: false })
export class GstinMatchesPanConstraint implements ValidatorConstraintInterface {
  validate(gstin: unknown, args: ValidationArguments): boolean {
    if (typeof gstin !== 'string') return false;
    const obj = args.object as { pan?: unknown };
    if (typeof obj.pan !== 'string') return false;
    const normalizedGstin = gstin.trim().toUpperCase();
    const normalizedPan = obj.pan.trim().toUpperCase();
    if (normalizedGstin.length < 12 || normalizedPan.length !== 10) return false;
    return normalizedGstin.slice(2, 12) === normalizedPan;
  }

  defaultMessage(): string {
    return 'GSTIN characters 3–12 must match PAN';
  }
}

export class UpsertCompanyProfileDto {
  @ApiProperty({ example: 'TechERP Solutions Pvt. Ltd.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  companyName!: string;

  @ApiProperty({ example: 'TechERP Information Systems Private Limited' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  legalName!: string;

  @ApiProperty({ example: '29AABCT1332L1ZM' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsNotEmpty()
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, {
    message: 'Invalid GSTIN format',
  })
  @Validate(GstinMatchesPanConstraint)
  gstin!: string;

  @ApiProperty({ example: 'AABCT1332L' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, {
    message: 'Invalid PAN format',
  })
  pan!: string;

  @ApiProperty({ example: 'ops@company.com' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail({}, { message: 'Invalid official email address' })
  email!: string;

  @ApiProperty({ example: '080-41239800' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @Matches(/^[0-9+\-\s()]{7,20}$/, {
    message: 'Invalid phone number format',
  })
  phone!: string;

  @ApiPropertyOptional({ example: 'https://company.com' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && v !== '')
  @IsUrl(
    { require_protocol: true },
    { message: 'Website must be a valid URL including http:// or https://' },
  )
  website?: string;

  @ApiProperty({ example: '14th Floor, Prestige Tech Park, Outer Ring Road' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  address!: string;

  @ApiPropertyOptional({ example: 'Bengaluru' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional({ example: 'Karnataka' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  state?: string;

  @ApiPropertyOptional({ example: '560103' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && v !== '')
  @Matches(/^[0-9]{6}$/, { message: 'Pincode must be a 6-digit number' })
  pincode?: string;
}
