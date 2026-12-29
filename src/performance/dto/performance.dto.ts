import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class ReviewPerformanceDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number | null;

  @IsIn(['Pending', 'In Review', 'Completed'])
  status!: 'Pending' | 'In Review' | 'Completed';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  kpiSummary?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  reviewCycle?: string;
}
