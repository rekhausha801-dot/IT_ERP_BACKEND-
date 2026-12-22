import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean } from 'class-validator';

export class UpsertNotificationSettingsDto {
  @ApiProperty({ example: true })
  @Type(() => Object)
  @IsBoolean()
  emailAlerts!: boolean;

  @ApiProperty({ example: true })
  @Type(() => Object)
  @IsBoolean()
  inAppAlerts!: boolean;

  @ApiProperty({ example: true })
  @Type(() => Object)
  @IsBoolean()
  overduePayments!: boolean;

  @ApiProperty({ example: true })
  @Type(() => Object)
  @IsBoolean()
  leaveApprovals!: boolean;

  @ApiProperty({ example: true })
  @Type(() => Object)
  @IsBoolean()
  contractRenewals!: boolean;
}
