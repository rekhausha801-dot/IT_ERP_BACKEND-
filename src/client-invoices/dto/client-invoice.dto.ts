import { Type } from 'class-transformer';
import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class CreateClientInvoiceDto {
  @IsUUID()
  clientId!: string;

  @IsUUID()
  projectId!: string;

  @IsDateString()
  issueDate!: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  subtotal!: number;

  @Type(() => Number)
  @IsNumber({}, { message: 'GST % is required' })
  @Min(0)
  @Max(100)
  gstRate!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  taxAmount?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  collectionOwner?: string;

  @IsOptional()
  @IsString()
  followUpNotes?: string;
}
