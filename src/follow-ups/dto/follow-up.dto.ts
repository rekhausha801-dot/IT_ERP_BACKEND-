import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FollowUpStatus, FollowUpType } from '@prisma/client';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateIf,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';

function IsTodayOrLater(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isTodayOrLater',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string' || !value) return false;
          const d = new Date(value);
          if (Number.isNaN(d.getTime())) return false;
          const today = new Date();
          today.setUTCHours(0, 0, 0, 0);
          return d.getTime() >= today.getTime();
        },
        defaultMessage() {
          return 'followUpDate must be today or later';
        },
      },
    });
  };
}

export class CreateFollowUpDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  clientId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  enquiryId!: string;

  @ApiPropertyOptional({ example: 'Follow-up' })
  @IsOptional()
  @IsString()
  enquiryStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assignedEmployeeId?: string;

  @ApiProperty({ example: '2026-12-20T10:00:00.000Z' })
  @ValidateIf(
    (o) =>
      o.enquiryStatus !== 'Converted' &&
      o.enquiryStatus !== 'Lost' &&
      o.enquiryStatus !== 'Cancelled' &&
      o.status !== FollowUpStatus.CANCELLED,
  )
  @IsDateString()
  @IsTodayOrLater()
  followUpDate!: string;

  @ApiPropertyOptional({ enum: FollowUpStatus })
  @IsOptional()
  @IsEnum(FollowUpStatus)
  status?: FollowUpStatus;

  @ApiPropertyOptional()
  @ValidateIf(
    (o) =>
      o.status === FollowUpStatus.CANCELLED || o.enquiryStatus === 'Cancelled',
  )
  @IsString()
  @IsNotEmpty({ message: 'cancelReason is required when status is Cancelled' })
  cancelReason?: string;

  @ApiPropertyOptional({ enum: FollowUpType, default: FollowUpType.CALL })
  @IsOptional()
  @IsEnum(FollowUpType)
  followUpType?: FollowUpType;

  @ApiProperty({ example: 'Demo follow-up call' })
  @IsString()
  @IsNotEmpty()
  subject!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ example: 'Approved' })
  @IsOptional()
  @IsString()
  outcome?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectManagerId?: string;
}

export class UpdateFollowUpDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  enquiryId?: string;

  @ApiPropertyOptional({ example: 'Follow-up' })
  @IsOptional()
  @IsString()
  enquiryStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assignedEmployeeId?: string;

  @ApiPropertyOptional()
  @ValidateIf((o) => o.enquiryStatus === 'Follow-up')
  @IsNotEmpty({ message: 'followUpDate is required when status is Follow-up' })
  @IsDateString()
  followUpDate?: string;

  @ApiPropertyOptional({ enum: FollowUpType })
  @IsOptional()
  @IsEnum(FollowUpType)
  followUpType?: FollowUpType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  subject?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ enum: FollowUpStatus })
  @IsOptional()
  @IsEnum(FollowUpStatus)
  status?: FollowUpStatus;

  @ApiPropertyOptional()
  @ValidateIf(
    (o) =>
      o.status === FollowUpStatus.CANCELLED || o.enquiryStatus === 'Cancelled',
  )
  @IsString()
  @IsNotEmpty({ message: 'cancelReason is required when status is Cancelled' })
  cancelReason?: string;

  @ApiPropertyOptional({ example: 'Approved' })
  @IsOptional()
  @IsString()
  outcome?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectManagerId?: string;
}

export class FollowUpQueryDto {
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
  clientId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  enquiryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assignedEmployeeId?: string;

  @ApiPropertyOptional({ enum: FollowUpStatus })
  @IsOptional()
  @IsEnum(FollowUpStatus)
  status?: FollowUpStatus;

  @ApiPropertyOptional()
  @ValidateIf(
    (o) =>
      o.status === FollowUpStatus.CANCELLED || o.enquiryStatus === 'Cancelled',
  )
  @IsString()
  @IsNotEmpty({ message: 'cancelReason is required when status is Cancelled' })
  cancelReason?: string;

  @ApiPropertyOptional({ example: 'Approved' })
  @IsOptional()
  @IsString()
  outcome?: string;
}

export class CreateCommunicationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  clientId!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  enquiryId!: string;

  @ApiPropertyOptional({ example: 'Follow-up' })
  @IsOptional()
  @IsString()
  enquiryStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ enum: FollowUpType, default: FollowUpType.CALL })
  @IsOptional()
  @IsEnum(FollowUpType)
  communicationType?: FollowUpType;

  @ApiProperty({ example: 'Requirement discussion call' })
  @IsString()
  @IsNotEmpty()
  subject!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  communicationDate?: string;
}

export class CancelFollowUpDto {
  @ApiProperty({ example: 'Client postponed project to next quarter' })
  @IsString()
  @IsNotEmpty({ message: 'cancelReason is required' })
  @Matches(/\S/, { message: 'cancelReason must not be empty or whitespace only' })
  cancelReason!: string;
}
