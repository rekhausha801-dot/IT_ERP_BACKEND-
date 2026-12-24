import {
  calculateEsiDeduction,
  calculatePfDeduction,
  calculatePfWages,
  calculatePayslipBreakdown,
  getEsiContributionPeriodMonths,
} from './payslip-calculator';

describe('Payslip Calculator (PF & ESI Rules)', () => {
  it('Aug 2026: applies legacy ceiling 15,000', () => {
    expect(
      calculatePfDeduction({ month: 8, year: 2026, pfWages: 25000 }),
    ).toBe(1800);
    expect(
      calculatePfDeduction({ month: 8, year: 2026, pfWages: 12000 }),
    ).toBe(1440);
  });

  it('Sep 2026: prorates 16/30 at 15,000 and 14/30 at 25,000', () => {
    expect(
      calculatePfDeduction({ month: 9, year: 2026, pfWages: 25000 }),
    ).toBe(2360);
    expect(
      calculatePfDeduction({ month: 9, year: 2026, pfWages: 30000 }),
    ).toBe(2360);
    expect(
      calculatePfDeduction({ month: 9, year: 2026, pfWages: 20000 }),
    ).toBe(2080);
  });

  it('Oct 2026: applies new ceiling 25,000', () => {
    expect(
      calculatePfDeduction({ month: 10, year: 2026, pfWages: 25000 }),
    ).toBe(3000);
    expect(
      calculatePfDeduction({ month: 10, year: 2026, pfWages: 30000 }),
    ).toBe(3000);
    expect(
      calculatePfDeduction({ month: 10, year: 2026, pfWages: 20000 }),
    ).toBe(2400);
  });

  it('adds back excluded allowances above 50% of total pay to PF wages', () => {
    // basic = 10000, allowances = 20000 -> total = 30000, 50% = 15000, excess = 5000 -> pfWages = 15000
    expect(calculatePfWages(10000, 20000)).toBe(15000);
    // basic = 20000, allowances = 5000 -> total = 25000, 50% = 12500, excess = 0 -> pfWages = 20000
    expect(calculatePfWages(20000, 5000)).toBe(20000);
  });

  it('ESI: 0.75% rounded up to next rupee within 21,000, and continues in contribution period', () => {
    expect(calculateEsiDeduction({ esiWages: 20000 })).toBe(150);
    expect(calculateEsiDeduction({ esiWages: 21000 })).toBe(158); // 21000 * 0.0075 = 157.5 -> ceil 158
    expect(calculateEsiDeduction({ esiWages: 21001 })).toBe(0);
    expect(
      calculateEsiDeduction({
        esiWages: 24000,
        coveredInContributionPeriod: true,
      }),
    ).toBe(180);
  });

  it('computes Apr-Sep and Oct-Mar ESI contribution periods', () => {
    expect(getEsiContributionPeriodMonths(2026, 8)).toEqual([
      { year: 2026, month: 4 },
      { year: 2026, month: 5 },
      { year: 2026, month: 6 },
      { year: 2026, month: 7 },
      { year: 2026, month: 8 },
      { year: 2026, month: 9 },
    ]);
    expect(getEsiContributionPeriodMonths(2027, 2)).toEqual([
      { year: 2026, month: 10 },
      { year: 2026, month: 11 },
      { year: 2026, month: 12 },
      { year: 2027, month: 1 },
      { year: 2027, month: 2 },
      { year: 2027, month: 3 },
    ]);
  });

  it('keeps PT and TDS manual (default 0) and computes net salary', () => {
    const res = calculatePayslipBreakdown({
      month: 10,
      year: 2026,
      basicSalary: 20000,
      hra: 2000,
      manualAllowance: 1000,
    });
    expect(res.allowances).toBe(3000);
    expect(res.grossSalary).toBe(23000);
    expect(res.pfDeduction).toBe(2400);
    expect(res.esiDeduction).toBe(0);
    expect(res.ptDeduction).toBe(0);
    expect(res.tdsDeduction).toBe(0);
    expect(res.deductions).toBe(2400);
    expect(res.netSalary).toBe(20600);
  });
});
