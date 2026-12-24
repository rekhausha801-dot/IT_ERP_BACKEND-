export interface PayslipTaxConfig {
  pfRate: number;
  pfWageCeiling: number;
  pfWageCeilingLegacy: number;
  pfCeilingEffectiveDate: string; // YYYY-MM-DD, e.g. '2026-09-17'
  esiRate: number;
  esiThreshold: number;
}

export const DEFAULT_PAYSLIP_TAX_CONFIG: PayslipTaxConfig = {
  pfRate: 12,
  pfWageCeiling: 25000,
  pfWageCeilingLegacy: 15000,
  pfCeilingEffectiveDate: '2026-09-17',
  esiRate: 0.75,
  esiThreshold: 21000,
};

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getEsiContributionPeriodMonths(
  year: number,
  month: number,
): Array<{ year: number; month: number }> {
  if (month >= 4 && month <= 9) {
    return [4, 5, 6, 7, 8, 9].map((m) => ({ year, month: m }));
  }
  const startYear = month >= 10 ? year : year - 1;
  return [
    { year: startYear, month: 10 },
    { year: startYear, month: 11 },
    { year: startYear, month: 12 },
    { year: startYear + 1, month: 1 },
    { year: startYear + 1, month: 2 },
    { year: startYear + 1, month: 3 },
  ];
}

export function calculatePfWages(
  basicSalary: number,
  allowances: number,
): number {
  const totalPay = basicSalary + allowances;
  const excessAllowance = Math.max(0, allowances - totalPay * 0.5);
  return round2(basicSalary + excessAllowance);
}

export function calculatePfDeduction(params: {
  month: number;
  year: number;
  pfWages: number;
  config?: Partial<PayslipTaxConfig>;
}): number {
  const cfg = { ...DEFAULT_PAYSLIP_TAX_CONFIG, ...params.config };
  const rate = cfg.pfRate / 100;
  const { month, year, pfWages } = params;
  if (pfWages <= 0 || rate <= 0) return 0;

  const [effYear, effMonth, effDay] = cfg.pfCeilingEffectiveDate
    .split('-')
    .map(Number);

  if (year < effYear || (year === effYear && month < effMonth)) {
    return round2(rate * Math.min(pfWages, cfg.pfWageCeilingLegacy));
  }

  if (year === effYear && month === effMonth && effDay > 1) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const oldDays = Math.min(daysInMonth, Math.max(0, effDay - 1));
    const newDays = Math.max(0, daysInMonth - oldDays);
    const oldPart = Math.min(
      (pfWages * oldDays) / daysInMonth,
      (cfg.pfWageCeilingLegacy * oldDays) / daysInMonth,
    );
    const newPart = Math.min(
      (pfWages * newDays) / daysInMonth,
      (cfg.pfWageCeiling * newDays) / daysInMonth,
    );
    return round2(rate * (oldPart + newPart));
  }

  return round2(rate * Math.min(pfWages, cfg.pfWageCeiling));
}

export function calculateEsiDeduction(params: {
  esiWages: number;
  coveredInContributionPeriod?: boolean;
  config?: Partial<PayslipTaxConfig>;
}): number {
  const cfg = { ...DEFAULT_PAYSLIP_TAX_CONFIG, ...params.config };
  const { esiWages, coveredInContributionPeriod = false } = params;
  if (esiWages <= 0 || cfg.esiRate <= 0) return 0;
  if (esiWages > cfg.esiThreshold && !coveredInContributionPeriod) {
    return 0;
  }
  return Math.ceil((esiWages * cfg.esiRate) / 100);
}

export function calculatePayslipBreakdown(params: {
  month: number;
  year: number;
  basicSalary: number;
  hra: number;
  manualAllowance?: number;
  ptDeduction?: number;
  tdsDeduction?: number;
  otherDeductions?: number;
  coveredInContributionPeriod?: boolean;
  config?: Partial<PayslipTaxConfig>;
}) {
  const basicSalary = round2(Math.max(0, params.basicSalary));
  const hra = round2(Math.max(0, params.hra));
  const manualAllowance = round2(Math.max(0, params.manualAllowance ?? 0));
  const allowances = round2(hra + manualAllowance);

  const pfWages = calculatePfWages(basicSalary, allowances);
  const pfDeduction = calculatePfDeduction({
    month: params.month,
    year: params.year,
    pfWages,
    config: params.config,
  });

  const esiWages = round2(basicSalary + allowances);
  const esiDeduction = calculateEsiDeduction({
    esiWages,
    coveredInContributionPeriod: params.coveredInContributionPeriod,
    config: params.config,
  });

  const ptDeduction = round2(Math.max(0, params.ptDeduction ?? 0));
  const tdsDeduction = round2(Math.max(0, params.tdsDeduction ?? 0));
  const otherDeductions = round2(Math.max(0, params.otherDeductions ?? 0));

  const deductions = round2(
    pfDeduction + esiDeduction + ptDeduction + tdsDeduction + otherDeductions,
  );
  const grossSalary = round2(basicSalary + allowances);
  const netSalary = round2(Math.max(0, grossSalary - deductions));

  return {
    basicSalary,
    hra,
    manualAllowance,
    allowances,
    grossSalary,
    pfWages,
    pfDeduction,
    esiDeduction,
    ptDeduction,
    tdsDeduction,
    otherDeductions,
    deductions,
    netSalary,
  };
}
