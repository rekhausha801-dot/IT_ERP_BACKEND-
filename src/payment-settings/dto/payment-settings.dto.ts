import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpsertPaymentSettingsDto {
  @ApiProperty({ example: 'HDFC Bank Ltd.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  bankName!: string;

  @ApiProperty({ example: 'ABC Traders Pvt. Ltd.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  accountName!: string;

  @ApiPropertyOptional({ example: '50200048192011' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  accountNumber?: string;

  @ApiProperty({ example: 'HDFC0000240' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'Invalid IFSC code format' })
  ifsc!: string;

  @ApiPropertyOptional({ example: 'abctraders@hdfcbank' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && v !== '')
  @Matches(/^[\w.-]{2,}@[a-zA-Z]{2,}$/, { message: 'Invalid UPI ID format' })
  upiId?: string;

  @ApiProperty({ example: 30, minimum: 0 })
  @IsInt()
  @Min(0)
  paymentTermsDays!: number;
}
