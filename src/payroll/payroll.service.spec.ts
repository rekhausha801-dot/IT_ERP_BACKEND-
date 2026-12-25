import { BadRequestException } from '@nestjs/common';
import { computeTotals, DEFAULT_PAYROLL_SETTINGS } from './payroll.service';

describe('PayrollService computeTotals', () => {
  it('applies 50% Labour Code wages rule and ₹25,000 PF ceiling', () => {
    const res = computeTotals(
      {
        basicSalary: 20000,
        hra: 20000,
        allowances: 10000,
        workingDays: 26,
        lopDays: 0,
      },
      DEFAULT_PAYROLL_SETTINGS,
    );
    // Gross = 50,000 -> 50% wageBase = 25,000 (greater than basic 20,000)
    // PF = 12% of 25,000 = 3,000; ESI = 0 (gross > 21,000)
    expect(res.grossSalary).toBe(50000);
    expect(res.pfDeduction).toBe(3000);
    expect(res.employerPf).toBe(3000);
    expect(res.esiDeduction).toBe(0);
    expect(res.employerEsi).toBe(0);
    // Employer PF does not reduce net pay
    expect(res.netPayable).toBe(47000);
  });

  it('applies ESI employee 0.75% and employer 3.25% when gross <= 21,000', () => {
    const res = computeTotals(
      {
        basicSalary: 12000,
        hra: 4000,
        allowances: 4000,
        workingDays: 26,
        lopDays: 0,
      },
      DEFAULT_PAYROLL_SETTINGS,
    );
    expect(res.grossSalary).toBe(20000);
    expect(res.esiDeduction).toBe(Math.round(20000 * 0.0075));
    expect(res.employerEsi).toBe(Math.round(20000 * 0.0325));
    expect(res.netPayable).toBe(res.grossSalary - res.totalDeductions);
  });

  it('calculates paidDays and LOP deduction from fixed monthly earnings', () => {
    const res = computeTotals(
      {
        basicSalary: 13000,
        hra: 13000,
        workingDays: 26,
        lopDays: 2,
      },
      DEFAULT_PAYROLL_SETTINGS,
    );
    expect(res.paidDays).toBe(24);
    expect(res.lopDeduction).toBe(2000);
  });

  it('throws BadRequestException when net pay is negative', () => {
    expect(() =>
      computeTotals(
        {
          basicSalary: 10000,
          otherDeductions: 15000,
        },
        DEFAULT_PAYROLL_SETTINGS,
      ),
    ).toThrow(BadRequestException);
  });
});
