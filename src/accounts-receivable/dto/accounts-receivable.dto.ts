import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const REQUIRED_REF_METHODS = new Set([
  'Bank Transfer',
  'UPI',
  'Card',
  'Cheque',
]);

export class QueryAccountsReceivableDto {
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

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class UpdateReceivableDto {
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  collectionOwner?: string;

  @IsOptional()
  @IsString()
  followUpNotes?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'New payment amount must be greater than 0' })
  paymentAmount?: number;

  @ValidateIf(
    (o) =>
      o.paymentAmount !== undefined &&
      o.paymentAmount !== null &&
      Number(o.paymentAmount) > 0,
  )
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Payment method is required when recording a payment' })
  paymentMethod?: string;

  @Transform(trimString)
  @ValidateIf(
    (o) =>
      o.paymentAmount !== undefined &&
      o.paymentAmount !== null &&
      Number(o.paymentAmount) > 0 &&
      REQUIRED_REF_METHODS.has(String(o.paymentMethod || '').trim()),
  )
  @IsString({ message: 'Reference number is required for this payment method' })
  @IsNotEmpty({ message: 'Reference number is required for this payment method' })
  referenceNumber?: string;

  @ValidateIf(
    (o) =>
      o.paymentAmount !== undefined &&
      o.paymentAmount !== null &&
      Number(o.paymentAmount) > 0,
  )
  @IsDateString({}, { message: 'Payment date is required when recording a payment' })
  paymentDate?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsDateString({}, { message: 'Next payment date must be a valid date' })
  nextPaymentDate?: string | null;
}
