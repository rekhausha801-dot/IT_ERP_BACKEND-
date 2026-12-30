import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateClientPaymentDto {
  @IsUUID()
  clientId!: string;

  @IsUUID()
  projectId!: string;

  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @IsNumber()
  @Min(0)
  amountReceived!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  advanceAmount?: number;

  @IsDateString()
  paymentDate!: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  paymentMethod!: string;

  @Transform(trimString)
  @ValidateIf((o) => String(o.paymentMethod || '').trim().toLowerCase() !== 'cash')
  @IsString({ message: 'Reference / UTR is required for non-Cash payments' })
  @IsNotEmpty({ message: 'Reference / UTR is required for non-Cash payments' })
  referenceNumber?: string;

  @IsOptional()
  @IsString()
  remarks?: string;
}
