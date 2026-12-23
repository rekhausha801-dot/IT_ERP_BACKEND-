import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';

export class UpsertTaxSettingsDto {
  @ApiProperty({ example: 18, minimum: 0, maximum: 40 })
  @IsNumber()
  @Min(0)
  @Max(40)
  gstRate!: number;

  @ApiProperty({ example: 12, minimum: 0, maximum: 20 })
  @IsNumber()
  @Min(0)
  @Max(20)
  pfRate!: number;

  @ApiProperty({ example: 21000, minimum: 0 })
  @IsNumber()
  @Min(0)
  esiThreshold!: number;

  @ApiProperty({ example: 200, minimum: 0 })
  @IsNumber()
  @Min(0)
  ptDefault!: number;

  @ApiProperty({ example: 10, minimum: 0, maximum: 30 })
  @IsNumber()
  @Min(0)
  @Max(30)
  tdsRate!: number;
}
