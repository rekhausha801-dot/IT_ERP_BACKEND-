import { IsDateString, IsIn, IsOptional, IsString } from 'class-validator';

export const REPORT_PERIODS = [
  'today',
  'week',
  'month',
  'last_month',
  'quarter',
  'last_quarter',
  'fy',
  'prev_fy',
  'custom',
] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const REPORT_TX_TYPES = [
  'ALL',
  'Revenue',
  'Collections',
  'Expenses',
] as const;

export type ReportTxType = (typeof REPORT_TX_TYPES)[number];

export class QueryFinancialReportsDto {
  @IsOptional()
  @IsIn(REPORT_PERIODS)
  period?: ReportPeriod;

  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @IsOptional()
  @IsDateString()
  toDate?: string;

  @IsOptional()
  @IsString()
  clientId?: string;

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsIn(REPORT_TX_TYPES)
  txType?: ReportTxType;
}
