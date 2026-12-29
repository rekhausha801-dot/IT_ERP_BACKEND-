import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Min,
  Validate,
  ValidateIf,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimOptionalUpper = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim().toUpperCase();
  return trimmed.length > 0 ? trimmed : undefined;
};

const trimOptional = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const MOBILE_REGEX = /^\d{10}$/;
const PINCODE_INDIA_REGEX = /^\d{6}$/;
const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

@ValidatorConstraint({ name: 'indiaPincode', async: false })
class IndiaPincodeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      return false;
    }
    const obj = args.object as { country?: unknown };
    const country = typeof obj.country === 'string' ? obj.country.trim().toLowerCase() : '';
    if (!country || country === 'india') {
      return PINCODE_INDIA_REGEX.test(value);
    }
    return true;
  }

  defaultMessage() {
    return 'Pincode must be 6 digits for India';
  }
}

export class CreateClientDto {
  @ApiProperty({ example: 'Acme Digital Pvt Ltd' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Company Name is required' })
  name!: string;

  @ApiProperty({ example: 'Ramesh Kumar' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Contact Person is required' })
  contactPerson!: string;

  @ApiProperty({ example: 'contact@acmedigital.com' })
  @Transform(trimString)
  @IsEmail({}, { message: 'Please enter a valid Email address' })
  @IsNotEmpty({ message: 'Email is required' })
  email!: string;

  @ApiProperty({ example: '9840000000' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Mobile is required' })
  @Matches(MOBILE_REGEX, { message: 'Mobile number must be 10 digits' })
  phone!: string;

  @ApiPropertyOptional({ example: '33AABCU9603R1ZM' })
  @Transform(trimOptionalUpper)
  @IsOptional()
  @IsString()
  @Matches(GST_REGEX, { message: 'Invalid GST number format (e.g. 22AAAAA0000A1Z5)' })
  gstNumber?: string;

  @ApiPropertyOptional({ example: 'AABCU9603R' })
  @Transform(trimOptionalUpper)
  @IsOptional()
  @IsString()
  @Matches(PAN_REGEX, { message: 'Invalid PAN number format (e.g. ABCDE1234F)' })
  panNumber?: string;

  @ApiProperty({ example: 'Enterprise' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Category is required' })
  category!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Billing Address is required' })
  address!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'City is required' })
  city!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'State is required' })
  state!: string;

  @ApiProperty({ default: 'India' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Country is required' })
  country!: string;

  @ApiProperty({ example: '600001' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Pincode is required' })
  @ValidateIf((o) => !o.country || o.country.trim().toLowerCase() === 'india')
  @Matches(PINCODE_INDIA_REGEX, { message: 'Pincode must be 6 digits for India' })
  pincode!: string;

  @ApiPropertyOptional()
  @Transform(trimOptional)
  @IsOptional()
  @IsString()
  relationshipManagerId?: string;

  @ApiProperty({ default: 'Active' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Status is required' })
  status!: string;
}

export class UpdateClientDto {
  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Company Name is required' })
  name?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Contact Person is required' })
  contactPerson?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsEmail({}, { message: 'Please enter a valid Email address' })
  @IsNotEmpty({ message: 'Email is required' })
  email?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Mobile is required' })
  @Matches(MOBILE_REGEX, { message: 'Mobile number must be 10 digits' })
  phone?: string;

  @ApiPropertyOptional()
  @Transform(trimOptionalUpper)
  @IsOptional()
  @IsString()
  @Matches(GST_REGEX, { message: 'Invalid GST number format (e.g. 22AAAAA0000A1Z5)' })
  gstNumber?: string;

  @ApiPropertyOptional()
  @Transform(trimOptionalUpper)
  @IsOptional()
  @IsString()
  @Matches(PAN_REGEX, { message: 'Invalid PAN number format (e.g. ABCDE1234F)' })
  panNumber?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Category is required' })
  category?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Billing Address is required' })
  address?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'City is required' })
  city?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'State is required' })
  state?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Country is required' })
  country?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Pincode is required' })
  @Validate(IndiaPincodeConstraint)
  pincode?: string;

  @ApiPropertyOptional()
  @Transform(trimOptional)
  @IsOptional()
  @IsString()
  relationshipManagerId?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Status is required' })
  status?: string;
}

export class ClientQueryDto {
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
  status?: string;
}
