import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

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

  @IsString()
  @IsNotEmpty()
  paymentMethod!: string;

  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @IsOptional()
  @IsString()
  remarks?: string;
}
