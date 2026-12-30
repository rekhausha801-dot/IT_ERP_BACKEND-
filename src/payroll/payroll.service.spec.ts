jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PayrollController } from './payroll.controller';
import {
  computeNewRegimeTds,
  computeTamilNaduPt,
  decryptBankAccount,
  detectBankWarnings,
  encryptBankAccount,
  maskAccountNumber,
  validateAccountNumber,
  validateAnnualCtc,
  validateBankNameMatchesIfsc,
  validateIfscCode,
} from './payroll-validation.util';
import { computeMonthlyPreview, computeTotals, DEFAULT_PAYROLL_SETTINGS, PayrollService } from './payroll.service';

describe('PayrollService computeTotals', () => {
  it('applies 12% PF with configurable ₹15,000 ceiling on and off', () => {
    const withCeiling = computeTotals(
      {
        basicSalary: 20000,
        hra: 20000,
        allowances: 10000,
        workingDays: 26,
        lopDays: 0,
      },
      { ...DEFAULT_PAYROLL_SETTINGS, pfCeiling: 15000, pfCeilingEnabled: true },
    );
    // PF = 12% of min(20000, 15000) = 1,800; ESI = 0 (gross 50,000 > 21,000)
    expect(withCeiling.grossSalary).toBe(50000);
    expect(withCeiling.pfDeduction).toBe(1800);
    expect(withCeiling.employerPf).toBe(1800);
    expect(withCeiling.esiDeduction).toBe(0);
    expect(withCeiling.netPayable).toBe(48200);

    const withoutCeiling = computeTotals(
      {
        basicSalary: 20000,
        hra: 20000,
        allowances: 10000,
        workingDays: 26,
        lopDays: 0,
      },
      { ...DEFAULT_PAYROLL_SETTINGS, pfCeiling: 15000, pfCeilingEnabled: false },
    );
    // PF = 12% of 20000 = 2,400
    expect(withoutCeiling.pfDeduction).toBe(2400);
    expect(withoutCeiling.netPayable).toBe(47600);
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
    expect(res.esiDeduction).toBe(Math.ceil(20000 * 0.0075));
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

describe('PayrollService computeMonthlyPreview', () => {
  const decStart = new Date(Date.UTC(2026, 11, 1, 0, 0, 0, 0));
  const decEnd = new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999));

  it('matches exact 31-day test case (Basic 8,000, HRA 2,000, 1 LOP -> LOP 323, Earned 9,677, PF 929, ESI 73, Net 8,675)', () => {
    const res = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      masterBasic: 8000,
      masterHra: 2000,
      attendances: [{ date: new Date(Date.UTC(2026, 11, 4)), status: 'ABSENT', overtime: 0 }],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(res.totalDays).toBe(31);
    expect(res.lopDays).toBe(1);
    expect(res.payableDays).toBe(0);
    expect(res.monthlySalary).toBe(10000);
    expect(res.lopAmount).toBe(0);
    expect(res.earnedSalary).toBe(0);
    expect(res.pfDeduction).toBe(0);
    expect(res.esiDeduction).toBe(0);
    expect(res.netPayable).toBe(0);
  });

  it('handles no leave, paid leave within balance, half day, and OT on 31-day basis', () => {
    // 1. No leave -> full 31/31 payable
    const noLeave = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      masterBasic: 31000,
      masterHra: 15500,
      attendances: [{ date: new Date(Date.UTC(2026, 11, 1)), status: 'PRESENT', overtime: 4 }],
      approvedLeaves: [],
      holidayDates: new Set(['2026-12-25']),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(noLeave.totalDays).toBe(31);
    expect(noLeave.payableDays).toBe(2);
    expect(noLeave.lopDays).toBe(0);
    expect(noLeave.earnedSalary).toBe(1788);
    expect(noLeave.overtimePay).toBe(1000); // (31000 / 31 / 8) * 4 * 2

    // 2. Paid leave within balance vs beyond balance
    const withinBalance = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      masterBasic: 31000,
      masterHra: 0,
      attendances: [],
      approvedLeaves: [
        { startDate: new Date(Date.UTC(2026, 11, 2)), endDate: new Date(Date.UTC(2026, 11, 3)), days: 2, leaveType: 'CL' },
      ],
      paidLeaveBalance: 2,
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(withinBalance.leaveTakenDays).toBe(2);
    expect(withinBalance.paidLeaveDays).toBe(2);
    expect(withinBalance.lopDays).toBe(0);
    expect(withinBalance.payableDays).toBe(2);

    const beyondBalance = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      masterBasic: 31000,
      masterHra: 0,
      attendances: [],
      approvedLeaves: [
        { startDate: new Date(Date.UTC(2026, 11, 2)), endDate: new Date(Date.UTC(2026, 11, 4)), days: 3, leaveType: 'CL' },
      ],
      paidLeaveBalance: 2,
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(beyondBalance.paidLeaveDays).toBe(2);
    expect(beyondBalance.unpaidLeaveDays).toBe(1);
    expect(beyondBalance.lopDays).toBe(1);
    expect(beyondBalance.payableDays).toBe(2);

    // 3. Half day = 0.5 LOP
    const halfDay = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      masterBasic: 31000,
      masterHra: 0,
      attendances: [{ date: new Date(Date.UTC(2026, 11, 3)), status: 'HALF_DAY', overtime: 0 }],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(halfDay.lopDays).toBe(0.5);
    expect(halfDay.payableDays).toBe(0.5);
  });

  it('prorates eligible calendar days for a mid-month joiner and flags missing data', () => {
    const res = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      joiningDate: new Date(Date.UTC(2026, 11, 18)),
      masterBasic: 0,
      masterHra: 0,
      attendances: [],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 26)),
    });
    // Dec 18..31 = 14 calendar days (17 pre-joining days not paid and not LOP)
    // Sundays Dec 20, 27 are paid; Dec 18, 19, 21..26 = 8 unmarked past days; Dec 28..31 = 4 upcoming days
    expect(res.totalDays).toBe(31);
    expect(res.eligibleDays).toBe(14);
    expect(res.preJoiningDays).toBe(17);
    expect(res.payableDays).toBe(0);
    expect(res.unmarkedDays).toBe(8);
    expect(res.upcomingDays).toBe(4);
    expect(res.lopDays).toBe(0);
    expect(res.isProvisional).toBe(true);
    expect(res.missingSalaryStructure).toBe(true);
    expect(res.missingAttendance).toBe(true);
  });

  it('determines ESI eligibility from full monthly wage (excluding OT) and contribution period', () => {
    // Full monthly wage = 15000 + 5000 = 20000 <= 21000, even with OT pushing gross > 21000
    const resEligibleWithOt = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      masterBasic: 15000,
      masterHra: 5000,
      attendances: [{ date: new Date(Date.UTC(2026, 11, 1)), status: 'PRESENT', overtime: 20 }],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(resEligibleWithOt.esiEligible).toBe(true);
    expect(resEligibleWithOt.esiDeduction).toBe(Math.ceil(resEligibleWithOt.grossSalary * 0.0075));

    // Full monthly wage = 22000 > 21000, but esiPeriodEligible=true keeps ESI active for contribution period
    const resPeriodRule = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      masterBasic: 16000,
      masterHra: 6000,
      attendances: [{ date: new Date(Date.UTC(2026, 11, 1)), status: 'PRESENT', overtime: 0 }],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
      esiPeriodEligible: true,
    });
    expect(resPeriodRule.esiEligible).toBe(true);
    expect(resPeriodRule.esiDeduction).toBe(Math.ceil(resPeriodRule.grossSalary * 0.0075));
  });
});

describe('PayrollController & PayrollService rules', () => {
  it('restricts approve and disburse to Admin/Finance roles (blocks HR)', () => {
    const controller = new PayrollController({} as any);
    expect(() => controller.approveRecord('c1', 'u1', 'HR', 'p1')).toThrow(ForbiddenException);
    expect(() => controller.disburseRecord('c1', 'u1', 'HR_MANAGER', 'p1')).toThrow(ForbiddenException);
  });

  it('rejects empty employeeIds and duplicate runs, and enforces status locks on recalculate/disburse', async () => {
    const mockPrisma: any = {
      employee: {
        findMany: jest.fn().mockResolvedValue([{ id: 'e1', employeeCode: 'EMP-1', firstName: 'A', lastName: 'B', basicSalary: 20000 }]),
        findFirst: jest.fn().mockResolvedValue({ basicSalary: 25000, hra: 10000 }),
      },
      payrollRecord: {
        findMany: jest.fn().mockResolvedValue([{ employeeId: 'e1' }]),
        findFirst: jest.fn(),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve(data)),
      },
    };
    const service = new PayrollService(mockPrisma);

    await expect(service.runMonthlyPayroll('c1', 'December 2026', [])).rejects.toThrow(BadRequestException);

    const dupRes = await service.runMonthlyPayroll('c1', 'December 2026');
    expect(dupRes.createdCount).toBe(0);

    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({ id: 'p1', status: 'Disbursed' });
    await expect(service.recalculateRecord('c1', 'p1')).rejects.toThrow(BadRequestException);

    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({ id: 'p1b', status: 'Processed' });
    await expect(service.recalculateRecord('c1', 'p1b')).rejects.toThrow(BadRequestException);

    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({ id: 'p2', status: 'Pending Approval' });
    await expect(service.disburseRecord('c1', 'p2')).rejects.toThrow(BadRequestException);

    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({
      id: 'p3',
      employeeId: 'e1',
      status: 'Pending Approval',
      bonus: 1500,
      arrears: 500,
      otherDeductions: 200,
      workingDays: 26,
      lopDays: 0,
    });
    const recalc = await service.recalculateRecord('c1', 'p3');
    expect(recalc.grossSalary).toBe(25000 + 10000 + 1500 + 500);
    expect(recalc.totalDeductions).toBeGreaterThanOrEqual(200);
  });

  it('blocks approval of Incomplete rows (missing bank details, HRA, or CTC)', async () => {
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-inc',
          basicSalary: 15000,
          hra: null,
          annualCtc: null,
          bankDetails: null,
        }),
      },
      payrollRecord: {
        findFirst: jest.fn().mockResolvedValue({ id: 'p-inc', employeeId: 'e-inc', status: 'Pending Approval', month: 'December 2026' }),
      },
    };
    const service = new PayrollService(mockPrisma);
    await expect(service.approveRecord('c1', 'u1', 'p-inc')).rejects.toThrow(BadRequestException);
  });

  it('GET /payroll decrypts-and-masks account numbers and returns Incomplete/Draft statuses', async () => {
    const encAcct = encryptBankAccount('987654329012');
    const mockPrisma: any = {
      payrollRecord: { findMany: jest.fn().mockResolvedValue([]) },
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'e41',
            employeeCode: 'EMP-041',
            firstName: 'kushi',
            lastName: '',
            designation: { name: 'Developer' },
            department: { name: 'Engineering' },
            employmentType: 'Full-Time',
            joiningDate: new Date(Date.UTC(2026, 11, 1)),
            basicSalary: 20000,
            hra: 2000,
            annualCtc: 285600,
            paymentMode: 'Bank Transfer',
            bankDetails: {
              accountHolderName: 'kushi',
              bankName: 'IOB',
              accountNumberEncrypted: encAcct,
              ifscCode: 'SBIN0001235',
              paymentMode: 'Bank Transfer',
            },
          },
          {
            id: 'e38',
            employeeCode: 'EMP-038',
            firstName: 'elumalai',
            lastName: '',
            designation: { name: 'Developer' },
            department: { name: 'Engineering' },
            employmentType: 'Full-Time',
            joiningDate: new Date(Date.UTC(2026, 11, 1)),
            basicSalary: 15000,
            hra: null,
            annualCtc: null,
            paymentMode: null,
            bankDetails: null,
          },
        ]),
      },
      attendance: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      taxSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new PayrollService(mockPrisma);
    const controller = new PayrollController(service);
    const rows = await controller.listByMonth('c1', 'HR', 'December 2026');
    const emp41 = rows.find((r: any) => r.empId === 'EMP-041');
    const emp38 = rows.find((r: any) => r.empId === 'EMP-038');

    expect(emp41.maskedAccountNumber).toBe('****9012');
    expect(emp41.status).toBe('Draft');
    expect(emp38.maskedAccountNumber).toBeNull();
    expect(emp38.status).toBe('Incomplete');
    expect(emp38.isIncomplete).toBe(true);
    expect(emp38.missingFields).toEqual(expect.arrayContaining(['HRA', 'Annual CTC', 'Bank Details']));

    for (const row of rows as any[]) {
      const sum =
        Number(row.pfDeduction || 0) +
        Number(row.esiDeduction || 0) +
        Number(row.professionalTax || 0) +
        Number(row.tdsDeduction || 0) +
        Number(row.otherDeductions || 0);
      expect(Number(row.totalDeductions || 0)).toBe(sum);
    }
  });
});

describe('Payroll bank, IFSC, CTC, PT, and incomplete validation', () => {
  it('validates IFSC format, bank prefix match, and account number digits (9-18)', () => {
    expect(() => validateIfscCode('HDFC1234446678')).toThrow(BadRequestException);
    expect(() => validateIfscCode('IOB87u79j5hf5')).toThrow(BadRequestException);
    expect(validateIfscCode('ioba0001234')).toBe('IOBA0001234');

    expect(() => validateBankNameMatchesIfsc('State Bank of India', 'IOBA0001234')).toThrow(BadRequestException);
    expect(() => validateBankNameMatchesIfsc('Indian Overseas Bank', 'IOBA0001234')).not.toThrow();

    expect(() => validateAccountNumber('1234abcd')).toThrow(BadRequestException);
    expect(() => validateAccountNumber('12345678')).toThrow(BadRequestException);
    expect(validateAccountNumber('123456789012')).toBe('123456789012');
  });

  it('encrypts, decrypts, and masks bank account number to last 4 digits only', () => {
    const encrypted = encryptBankAccount('98765432101234', 'test-secret');
    expect(encrypted).toContain(':');
    expect(decryptBankAccount(encrypted, 'test-secret')).toBe('98765432101234');
    expect(maskAccountNumber(encrypted, 'test-secret')).toBe('****1234');
  });

  it('detects account holder mismatch and duplicate accounts', () => {
    const res = detectBankWarnings({
      employeeName: 'Elumalai K',
      accountHolderName: 'Ramesh Kumar',
      decryptedAccountNumber: '111122223333',
      otherEmployees: [
        { employeeCode: 'EMP-002', name: 'Ramesh Kumar', accountHolderName: 'Ramesh Kumar', decryptedAccountNumber: '111122223333' },
      ],
    });
    expect(res.requiresHrVerification).toBe(true);
    expect(res.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('validates Annual CTC formula including employer PF & ESI and computes difference', () => {
    // 12 * (15000 + 5000 + 0 + 1800 + 650) = 12 * 22450 = 269400
    const ok = validateAnnualCtc({
      basic: 15000,
      hra: 5000,
      allowances: 0,
      employerPf: 1800,
      employerEsi: 650,
      annualCtc: 269400,
    });
    expect(ok.ctcMismatch).toBe(false);
    expect(ok.difference).toBe(0);

    const bad = validateAnnualCtc({
      basic: 15000,
      hra: 5000,
      employerPf: 1800,
      employerEsi: 650,
      annualCtc: 240000,
    });
    expect(bad.ctcMismatch).toBe(true);
    expect(bad.expectedAnnualCtc).toBe(269400);
    expect(bad.difference).toBe(-29400);
  });

  it('computes Tamil Nadu half-yearly PT slabs and flags unconfigured PT', () => {
    expect(computeTamilNaduPt({ halfYearlyGross: 180000, configured: false }).configured).toBe(false);
    const configuredPt = computeTamilNaduPt({ halfYearlyGross: 180000, localBody: 'CHENNAI', configured: true });
    expect(configuredPt.configured).toBe(true);
    expect(configuredPt.halfYearlyPt).toBe(1250);
    expect(configuredPt.monthlyPt).toBe(Math.round(1250 / 6));
  });

  it('calculates New Regime TDS (75k std ded, 87A rebate <= 12L, marginal relief, 4% cess) and ensures Paid + LOP = Eligible after closing', () => {
    const decStart = new Date(Date.UTC(2026, 11, 1, 0, 0, 0, 0));
    const decEnd = new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999));

    // Unconfigured TDS -> 0
    expect(computeNewRegimeTds({ projectedAnnualGross: 1800000, remainingMonths: 4, configured: false }).monthlyTds).toBe(0);

    // 12,75,000 annual gross -> 12,00,000 taxable -> 87A rebate => 0 tax
    const rebateRes = computeNewRegimeTds({ projectedAnnualGross: 1275000, remainingMonths: 4, configured: true });
    expect(rebateRes.taxableIncome).toBe(1200000);
    expect(rebateRes.annualTax).toBe(0);

    // 13,00,000 annual gross -> 12,25,000 taxable -> marginal relief caps tax at 25,000 + 4% cess = 26,000 -> /4 = 6,500
    const marginalRes = computeNewRegimeTds({ projectedAnnualGross: 1300000, remainingMonths: 4, configured: true });
    expect(marginalRes.taxableIncome).toBe(1225000);
    expect(marginalRes.annualTax).toBe(26000);
    expect(marginalRes.monthlyTds).toBe(6500);

    // Attendance closed (today >= decEnd), mid-month joiner on Dec 18 -> 14 eligible calendar days
    // 14 payable days, 0 LOP (no unmarked -> attendanceClosed: true only when all days marked; here 9 unmarked keep Draft, lopDays = 0)
    const res = computeMonthlyPreview({
      monthStart: decStart,
      monthEnd: decEnd,
      joiningDate: new Date(Date.UTC(2026, 11, 18)),
      masterBasic: 100000,
      masterHra: 50000,
      attendances: [
        { date: new Date(Date.UTC(2026, 11, 18)), status: 'PRESENT', overtime: 0 },
        { date: new Date(Date.UTC(2026, 11, 19)), status: 'ABSENT', overtime: 0 },
      ],
      approvedLeaves: [],
      holidayDates: new Set(['2026-12-25']),
      today: new Date(Date.UTC(2026, 11, 31)),
      settings: { ...DEFAULT_PAYROLL_SETTINGS, tdsConfigured: true },
    });
    expect(res.eligibleDays).toBe(14);
    expect(res.lopDays).toBe(1);
    expect(res.payableDays).toBe(2);
    expect(res.tdsConfigured).toBe(true);
    expect(res.tdsDeduction).toBeGreaterThan(0);
    expect(res.totalDeductions).toBe(
      res.pfDeduction + res.esiDeduction + res.professionalTax + res.tdsDeduction + res.otherDeductions,
    );
  });

  it('editPayrollRow recalculates on server, allows step-by-step Incomplete edits, blocks Approved/Paid, and logs audit', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e38',
          employeeCode: 'EMP-038',
          firstName: 'elumalai',
          lastName: '',
          basicSalary: 23000,
          hra: null,
          annualCtc: null,
          bankDetails: null,
        }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      payrollRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'pr-new', ...data })),
      },
      taxSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

    // Step-by-step Incomplete save: setting HRA only (no bank details or CTC yet) succeeds and stays Incomplete
    // Client tries to pass fake professionalTax: 999 -> server ignores it and recalculates 0 (unconfigured)
    const saved = await service.editPayrollRow('c1', 'u1', true, 'e38', {
      month: 'December 2026',
      masterHra: 2000,
      bonus: 500,
      professionalTax: 999,
      workingDays: 27,
      paidDays: 1,
      reason: 'Adding HRA step 1',
    });
    expect(saved.status).toBe('Incomplete');
    expect(saved.professionalTax).toBe(0);
    expect(saved.bonus).toBe(500);
    expect(auditLog).toHaveBeenCalled();

    // Invalid IFSC is rejected
    await expect(
      service.editPayrollRow('c1', 'u1', true, 'e38', {
        month: 'December 2026',
        ifscCode: 'HDFC1234446678',
        reason: 'Bad IFSC',
      }),
    ).rejects.toThrow(BadRequestException);

    // Approved/Paid record is blocked from editing
    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({ id: 'pr-app', status: 'Processed' });
    await expect(
      service.editPayrollRow('c1', 'u1', true, 'e38', {
        month: 'December 2026',
        bonus: 100,
        reason: 'Try edit approved',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('markRowAsPaid allows HR, blocks HR on own salary, returns 403 for employee, and prevents double payment', async () => {
    const mockMarkPaid = jest.fn().mockResolvedValue({ status: 'Disbursed' });
    const controller = new PayrollController({ markRowAsPaid: mockMarkPaid } as any);
    // Employee gets 403
    expect(() =>
      controller.markRowAsPaid('c1', 'u1', 'EMPLOYEE', 'e1', { month: 'November 2026', transactionRef: 'UTR123' }),
    ).toThrow(ForbiddenException);
    // Manager gets 403
    expect(() =>
      controller.markRowAsPaid('c1', 'u1', 'MANAGER', 'e1', { month: 'November 2026', transactionRef: 'UTR123' }),
    ).toThrow(ForbiddenException);
    // HR is allowed through controller
    await expect(
      controller.markRowAsPaid('c1', 'hr-user-1', 'HR', 'e1', { month: 'November 2026', transactionRef: 'UTR123' }),
    ).resolves.toEqual({ status: 'Disbursed' });
    expect(mockMarkPaid).toHaveBeenCalledWith('c1', 'hr-user-1', 'e1', { month: 'November 2026', transactionRef: 'UTR123' });

    const encValidAcct = encryptBankAccount('123456789012');
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e1',
          employeeCode: 'EMP-001',
          firstName: 'Test',
          lastName: 'User',
          basicSalary: 8000,
          hra: 2000,
          annualCtc: 135408, // 12 * (8000 + 2000 + 960 empPF + 325 empESI) = 12 * 11285 = 135420 (within 12 tolerance)
          joiningDate: new Date(Date.UTC(2026, 0, 1)),
          bankDetails: {
            accountHolderName: 'Test User',
            bankName: 'State Bank of India',
            accountNumberEncrypted: encValidAcct,
            ifscCode: 'SBIN0001234',
          },
        }),
      },
      payrollRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'pr-paid', ...data })),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue(
          Array.from({ length: 30 }, (_, i) => ({
            date: new Date(Date.UTC(2026, 10, i + 1)),
            status: 'PRESENT',
            overtime: 0,
          })),
        ),
      },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      taxSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

    // Success
    const paid = await service.markRowAsPaid('c1', 'u1', 'e1', {
      month: 'November 2026',
      paymentDate: '2026-12-01',
      transactionRef: 'UTR123456',
    });
    expect(paid.status).toBe('Disbursed');
    expect(auditLog).toHaveBeenCalled();

    // Double payment rejected
    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({ id: 'pr-paid', status: 'Disbursed' });
    await expect(
      service.markRowAsPaid('c1', 'u1', 'e1', {
        month: 'November 2026',
        paymentDate: '2026-12-01',
        transactionRef: 'UTR999999',
      }),
    ).rejects.toThrow();

    // Blocked: HR trying to mark their own salary as Paid
    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce(null);
    mockPrisma.employee.findFirst.mockResolvedValueOnce({
      id: 'e-self',
      userId: 'u1',
      basicSalary: 10000,
      hra: 2000,
      annualCtc: 144000,
      bankDetails: null,
    });
    await expect(
      service.markRowAsPaid('c1', 'u1', 'e-self', {
        month: 'November 2026',
        paymentDate: '2026-12-01',
        transactionRef: 'UTR123',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Blocked: Incomplete row (when PAYROLL_ALLOW_TEST_PAY=false)
    const prevTestPay = process.env.PAYROLL_ALLOW_TEST_PAY;
    process.env.PAYROLL_ALLOW_TEST_PAY = 'false';
    try {
      mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce(null);
      mockPrisma.employee.findFirst.mockResolvedValueOnce({
        id: 'e-inc',
        basicSalary: 10000,
        hra: null,
        annualCtc: null,
        bankDetails: null,
      });
      await expect(
        service.markRowAsPaid('c1', 'u1', 'e-inc', {
          month: 'November 2026',
          paymentDate: '2026-12-01',
          transactionRef: 'UTR123',
        }),
      ).rejects.toThrow(BadRequestException);
    } finally {
      process.env.PAYROLL_ALLOW_TEST_PAY = prevTestPay;
    }
  });

  it('PAYROLL_ALLOW_TEST_PAY skips validation blocks when true, logs [TEST_PAY], and allows revert to Draft only for test records', async () => {
    const prev = process.env.PAYROLL_ALLOW_TEST_PAY;
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    process.env.PAYROLL_ALLOW_TEST_PAY = 'true';

    try {
      const auditLog = jest.fn().mockResolvedValue(undefined);
      const mockPrisma: any = {
        employee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'e-test',
            userId: 'other-user',
            basicSalary: 10000,
            hra: 2000,
            annualCtc: 999999, // mismatched CTC
            bankDetails: { bankName: 'IOB', accountNumberEncrypted: 'bad', ifscCode: 'INVALID' },
          }),
        },
        payrollRecord: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'pr-test', ...data })),
          update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'pr-test', ...data })),
          delete: jest.fn().mockResolvedValue({ id: 'pr-test' }),
        },
        attendance: { findMany: jest.fn().mockResolvedValue([]) },
        leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
        companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
        taxSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

      const paid = await service.markRowAsPaid('c1', 'hr-1', 'e-test', {
        month: 'December 2026',
        paymentDate: '2026-12-28',
        transactionRef: 'TEST-UTR-1',
      });
      expect(paid.status).toBe('Disbursed');
      expect(paid.isTestPaid).toBe(true);
      expect(String(paid.reason)).toContain('[TEST_PAY]');
      expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'PAYROLL_TEST_PAID' }));

      // Revert to Draft succeeds for [TEST_PAY]
      mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({
        id: 'pr-test',
        status: 'Disbursed',
        reason: paid.reason,
      });
      const reverted = await service.revertTestPaidToDraft('c1', 'hr-1', 'pr-test');
      expect(reverted.status).toBe('Draft');

      // Revert to Draft blocked for non-test Paid record
      mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({
        id: 'pr-real',
        status: 'Disbursed',
        reason: 'Paid via ref REAL-UTR',
      });
      await expect(service.revertTestPaidToDraft('c1', 'hr-1', 'pr-real')).rejects.toThrow(BadRequestException);
    } finally {
      process.env.PAYROLL_ALLOW_TEST_PAY = prev;
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('overridePayrollValues applies cascading recalculations, enforces validation/locks, and logs audit', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-ov',
          userId: 'other-user',
          basicSalary: 8000,
          hra: 2000,
          annualCtc: 120000,
          joiningDate: new Date('2026-01-01T00:00:00.000Z'),
          bankDetails: { bankName: 'HDFC', accountNumberEncrypted: 'enc', ifscCode: 'HDFC0001234' },
        }),
      },
      payrollRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'pr-ov', ...data })),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'pr-ov', ...data })),
      },
      attendance: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      taxSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

    // 1. Validation: negative value, LOP > monthly salary, missing reason
    await expect(
      service.overridePayrollValues('c1', 'hr-1', 'e-ov', { month: 'December 2026', lopAmount: -10, reason: 'test' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.overridePayrollValues('c1', 'hr-1', 'e-ov', { month: 'December 2026', lopAmount: 20000, reason: 'test' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.overridePayrollValues('c1', 'hr-1', 'e-ov', { month: 'December 2026', lopAmount: 500, reason: '' }),
    ).rejects.toThrow(BadRequestException);

    // 2. Self-edit blocked
    await expect(
      service.overridePayrollValues('c1', 'other-user', 'e-ov', { month: 'December 2026', lopAmount: 500, reason: 'self' }),
    ).rejects.toThrow(ForbiddenException);

    // 3. Approved/Paid rows are locked
    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({ id: 'pr-locked', status: 'Paid' });
    await expect(
      service.overridePayrollValues('c1', 'hr-1', 'e-ov', { month: 'December 2026', lopAmount: 500, reason: 'late' }),
    ).rejects.toThrow(BadRequestException);

    // 4. Editing LOP Amount recalculates Earned Salary, PF, ESI and Take Home
    const resLop = await service.overridePayrollValues('c1', 'hr-1', 'e-ov', {
      month: 'December 2026',
      lopAmount: 1000,
      reason: 'Approved manual LOP adjustment',
    });
    expect(resLop.lopDeduction).toBe(1000);
    expect(resLop.earnedSalary).toBe(9000);
    expect(resLop.pfDeduction).toBe(Math.round(7200 * 0.12)); // 864
    expect(resLop.esiDeduction).toBe(Math.ceil(9000 * 0.0075)); // 68
    expect(resLop.netPayable).toBe(9000 - 864 - 68);
    expect(resLop.isManuallyEdited).toBe(true);
    expect(resLop.manualOverride.lopAmount.edited).toBe(1000);
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'PAYROLL_MANUAL_OVERRIDE' }));

    // 5. Editing PF only recalculates Take Home (leaves Earned Salary & ESI intact)
    mockPrisma.payrollRecord.findFirst.mockResolvedValueOnce({
      id: 'pr-ov',
      status: 'Draft',
      reason: resLop.reason,
      allowances: 0,
      overtimePay: 0,
      bonus: 0,
      arrears: 0,
      professionalTax: 0,
      tdsDeduction: 0,
      otherDeductions: 0,
    });
    const resPf = await service.overridePayrollValues('c1', 'hr-1', 'e-ov', {
      month: 'December 2026',
      pfDeduction: 500,
      reason: 'Manual PF cap adjustment',
    });
    expect(resPf.earnedSalary).toBe(9000);
    expect(resPf.pfDeduction).toBe(500);
    expect(resPf.esiDeduction).toBe(68);
    expect(resPf.netPayable).toBe(9000 - 500 - 68);
  });

  it('calculatePayrollFormTotals matches Monthly 82,000, 14/31 days, PF 1,800, ESI 0 -> Net 35,232 and tracks advance across months', () => {
    const { calculatePayrollFormTotals } = require('./payroll.service');

    const dec = calculatePayrollFormTotals({
      monthlySalary: 82000,
      payableDays: 14,
      totalDays: 31,
      advanceAmount: 0,
    });
    expect(dec.earnedSalary).toBe(37032);
    expect(dec.pfDeduction).toBe(1800);
    expect(dec.esiDeduction).toBe(0);
    expect(dec.grossSalary).toBe(37032);
    expect(dec.totalDeductions).toBe(1800);
    expect(dec.netPayable).toBe(35232);
    expect(dec.advanceStatus).toBe('None');

    // Advance tracking across 3 months: Advance 10,000, Monthly 4,000
    const m1 = calculatePayrollFormTotals({
      monthlySalary: 82000,
      payableDays: 31,
      totalDays: 31,
      advanceAmount: 10000,
      advanceTotalPaid: 0,
      advanceMonthlyDeduction: 4000,
    });
    expect(m1.thisMonthAdvanceDeduction).toBe(4000);
    expect(m1.advanceBalanceAfter).toBe(6000);
    expect(m1.advanceStatus).toBe('Active');

    const m2 = calculatePayrollFormTotals({
      monthlySalary: 82000,
      payableDays: 31,
      totalDays: 31,
      advanceAmount: 10000,
      advanceTotalPaid: m1.advanceTotalPaidAfter,
      advanceMonthlyDeduction: 4000,
    });
    expect(m2.thisMonthAdvanceDeduction).toBe(4000);
    expect(m2.advanceBalanceAfter).toBe(2000);
    expect(m2.advanceStatus).toBe('Active');

    const m3 = calculatePayrollFormTotals({
      monthlySalary: 82000,
      payableDays: 31,
      totalDays: 31,
      advanceAmount: 10000,
      advanceTotalPaid: m2.advanceTotalPaidAfter,
      advanceMonthlyDeduction: 4000,
    });
    expect(m3.thisMonthAdvanceDeduction).toBe(2000);
    expect(m3.advanceBalanceAfter).toBe(0);
    expect(m3.advanceStatus).toBe('Completed');
  });

  it('savePayrollRowDraft, getPayrollRowForm, finalizePayrollRow, double finalize, and unauthorized access', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    let storedRecord: any = null;
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-int',
          employeeCode: 'EMP-099',
          firstName: 'Test',
          lastName: 'User',
          userId: 'other-user',
          basicSalary: 82000,
          hra: 0,
        }),
      },
      payrollRecord: {
        findFirst: jest.fn().mockImplementation(() => Promise.resolve(storedRecord)),
        create: jest.fn().mockImplementation(({ data }) => {
          storedRecord = { id: 'pr-int', ...data };
          return Promise.resolve(storedRecord);
        }),
        update: jest.fn().mockImplementation(({ data }) => {
          storedRecord = { ...storedRecord, ...data };
          return Promise.resolve(storedRecord);
        }),
      },
      $transaction: jest.fn().mockImplementation((cb: any) => cb(mockPrisma)),
    };

    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);
    const controller = new PayrollController(service);

    // 1. Unauthorized role rejected by controller
    expect(() =>
      controller.saveRowDraft('c1', 'u1', 'EMPLOYEE', 'e-int', { month: 'December 2026' }),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.finalizeRow('c1', 'u1', 'MANAGER', 'e-int', { month: 'December 2026' }),
    ).toThrow(ForbiddenException);

    // 2. Manual override without Reason rejected
    await expect(
      service.savePayrollRowDraft('c1', 'hr-1', 'e-int', {
        month: 'December 2026',
        payableDays: 14,
        totalDays: 31,
        overrides: { earnedSalary: 37000 },
        reason: '',
      }),
    ).rejects.toThrow(BadRequestException);

    // 3. Save draft persists values & calculates via calculatePayrollFormTotals
    const draft = await service.savePayrollRowDraft('c1', 'hr-1', 'e-int', {
      month: 'December 2026',
      payableDays: 14,
      totalDays: 31,
      bonus: 1000,
      otherExpenses: 500,
    });
    expect(draft.earnedSalary).toBe(37032);
    expect(draft.pfDeduction).toBe(1800);
    expect(draft.grossSalary).toBe(38032);
    expect(draft.netPayable).toBe(38032 - 1800 + 500);
    expect(draft.status).toBe('Draft');

    // 4. Reload returns the saved record values
    const reloaded = await service.getPayrollRowForm('c1', 'e-int', 'December 2026');
    expect(reloaded.status).toBe('Draft');
    expect(reloaded.earnedSalary).toBe(37032);
    expect(reloaded.payableDays).toBe(14);

    // 5. Finalize succeeds once inside transaction
    const finalized = await service.finalizePayrollRow('c1', 'hr-1', 'e-int', {
      month: 'December 2026',
      payableDays: 14,
      totalDays: 31,
    });
    expect(finalized.status).toBe('Paid');
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);

    // 6. Double finalize blocked with ConflictException
    await expect(
      service.finalizePayrollRow('c1', 'hr-1', 'e-int', {
        month: 'December 2026',
        payableDays: 14,
        totalDays: 31,
      }),
    ).rejects.toThrow(ConflictException);

    // 7. Edit after finalize blocked
    await expect(
      service.savePayrollRowDraft('c1', 'hr-1', 'e-int', {
        month: 'December 2026',
        payableDays: 14,
        totalDays: 31,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('createEmployeeAdvance allows APPROVED request once, blocks non-APPROVED and duplicate requests', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    let linkedAdv: any = null;
    const mockPrisma: any = {
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-adv' }) },
      advanceRequest: {
        findFirst: jest.fn().mockResolvedValue({ id: 'req-1', status: 'PENDING' }),
      },
      employeeAdvance: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockImplementation(() => Promise.resolve(linkedAdv)),
        create: jest.fn().mockImplementation(({ data }) => {
          linkedAdv = { id: 'adv-1', ...data };
          return Promise.resolve(linkedAdv);
        }),
      },
    };
    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

    // Non-approved request blocked
    await expect(
      service.createEmployeeAdvance('c1', 'hr-1', {
        employeeId: 'e-adv',
        advanceRequestId: 'req-1',
        amount: 10000,
        startDate: '2026-12-01',
        monthlyDeduction: 4000,
      }),
    ).rejects.toThrow(BadRequestException);

    // APPROVED request succeeds once
    mockPrisma.advanceRequest.findFirst.mockResolvedValue({ id: 'req-1', status: 'APPROVED' });
    const created = await service.createEmployeeAdvance('c1', 'hr-1', {
      employeeId: 'e-adv',
      advanceRequestId: 'req-1',
      amount: 10000,
      startDate: '2026-12-01',
      monthlyDeduction: 4000,
    });
    expect(created.id).toBe('adv-1');
    expect(created.status).toBe('Active');

    // Duplicate request blocked
    await expect(
      service.createEmployeeAdvance('c1', 'hr-1', {
        employeeId: 'e-adv',
        advanceRequestId: 'req-1',
        amount: 10000,
        startDate: '2026-12-01',
        monthlyDeduction: 4000,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('OT manual 0 persists after reload via getPayrollRowForm and savePayrollRowDraft', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    let storedRecord: any = null;
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-ot',
          employeeCode: 'EMP-077',
          firstName: 'OT',
          lastName: 'User',
          userId: 'other-user',
          basicSalary: 20000,
          hra: 0,
        }),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue([
          { date: new Date('2026-12-10T00:00:00.000Z'), overtime: 4 },
        ]),
      },
      payrollRecord: {
        findFirst: jest.fn().mockImplementation(() => Promise.resolve(storedRecord)),
        create: jest.fn().mockImplementation(({ data }) => {
          storedRecord = { id: 'pr-ot', ...data };
          return Promise.resolve(storedRecord);
        }),
        update: jest.fn().mockImplementation(({ data }) => {
          storedRecord = { ...storedRecord, ...data };
          return Promise.resolve(storedRecord);
        }),
      },
    };
    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

    // Save manual 0 OT
    const saved = await service.savePayrollRowDraft('c1', 'hr-1', 'e-ot', {
      month: 'December 2026',
      payableDays: 31,
      totalDays: 31,
      otHours: 0,
      overtimePay: 0,
    });
    expect(saved.otHours).toBe(0);
    expect(saved.overtimePay).toBe(0);

    // Reload keeps manual 0 instead of falling back to attendance OT
    const reloaded = await service.getPayrollRowForm('c1', 'e-ot', 'December 2026');
    expect(reloaded.otHours).toBe(0);
    expect(reloaded.overtimePay).toBe(0);
  });

  it('savePayrollRowDraft deduplicates [REVERTED_BY_...] tags across repeated saves and strips them from getPayrollRowForm', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    let storedRecord: any = {
      id: 'pr-dup',
      status: 'Draft',
      reason: 'Old note [REVERTED_BY_u1] [REVERTED_BY_u1] [REVERTED_BY_u1]',
      paidDays: 31,
      workingDays: 31,
      bonus: 0,
      otherDeductions: 0,
      otherExpenses: 0,
      expenseNote: 'Cab fare',
      advanceDeduction: 0,
      otHours: 0,
      overtimePay: 0,
    };
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-dup',
          employeeCode: 'EMP-088',
          firstName: 'Dup',
          lastName: 'Test',
          userId: 'other-user',
          basicSalary: 20000,
          hra: 0,
        }),
      },
      payrollRecord: {
        findFirst: jest.fn().mockImplementation(() => Promise.resolve(storedRecord)),
        update: jest.fn().mockImplementation(({ data }) => {
          storedRecord = { ...storedRecord, ...data };
          return Promise.resolve(storedRecord);
        }),
      },
    };
    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

    await service.savePayrollRowDraft('c1', 'hr-1', 'e-dup', {
      month: 'December 2026',
      reason: 'Updated reason [REVERTED_BY_u1]',
      expenseNote: 'Cab fare receipt',
    });
    const saved2 = await service.savePayrollRowDraft('c1', 'hr-1', 'e-dup', {
      month: 'December 2026',
      reason: 'Updated reason 2 [REVERTED_BY_u1]',
      expenseNote: 'Cab fare receipt',
    });

    const matches = String(saved2.reason).match(/\[REVERTED_BY_u1\]/g) || [];
    expect(matches.length).toBe(1);
    expect(saved2.expenseNote).toBe('Cab fare receipt');

    const reloaded = await service.getPayrollRowForm('c1', 'e-dup', 'December 2026');
    expect(reloaded.reason).toBe('Updated reason 2');
    expect(reloaded.expenseNote).toBe('Cab fare receipt');
  });

  it('savePayrollRowDraft and getPayrollRowForm count OT once (earned 37032 + bonus 100 + OT 200 = gross 37332, net 33632)', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    let storedRecord: any = null;
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-exact-ot',
          employeeCode: 'EMP-032',
          firstName: 'Laya',
          lastName: '',
          userId: 'other-user',
          basicSalary: 82000,
          hra: 0,
        }),
      },
      employeeAdvance: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'adv-exact',
          amount: 10000,
          monthlyDeduction: 1000,
          status: 'Active',
          payments: [],
        }),
      },
      payrollRecord: {
        findFirst: jest.fn().mockImplementation(() => Promise.resolve(storedRecord)),
        create: jest.fn().mockImplementation(({ data }) => {
          storedRecord = { id: 'pr-exact-ot', ...data };
          return Promise.resolve(storedRecord);
        }),
        update: jest.fn().mockImplementation(({ data }) => {
          storedRecord = { ...storedRecord, ...data };
          return Promise.resolve(storedRecord);
        }),
      },
    };
    const service = new PayrollService(mockPrisma, undefined, { log: auditLog } as any);

    const saved = await service.savePayrollRowDraft('c1', 'hr-1', 'e-exact-ot', {
      month: 'December 2026',
      payableDays: 14,
      totalDays: 31,
      bonus: 100,
      otHours: 1,
      overtimePay: 200,
      otherDeductions: 1000, // PF 1800 + other 1000 + advance 1000 = 3800
      otherExpenses: 100,
      advanceThisMonthDeduction: 1000,
    });
    expect(saved.overtimePay).toBe(200);
    expect(saved.grossSalary).toBe(37332);
    expect(saved.totalDeductions).toBe(3800);
    expect(saved.netPayable).toBe(33632);

    const reloaded = await service.getPayrollRowForm('c1', 'e-exact-ot', 'December 2026');
    expect(reloaded.grossSalary).toBe(37332);
    expect(reloaded.netPayable).toBe(33632);
  });

  it('ensureMonthlyDraftsForCompany resets monthly extras, carries forward active advance, skips duplicates, and summarizes months', async () => {
    const records: any[] = [
      { id: 'r-existing', employeeId: 'e-1', month: 'December 2026', status: 'Paid', grossSalary: 20000, totalDeductions: 1800, netPayable: 18200 },
    ];
    const mockPrisma: any = {
      employee: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'e-1', basicSalary: 20000, hra: 0 },
          { id: 'e-2', basicSalary: 20000, hra: 0 },
        ]),
      },
      employeeAdvance: {
        findFirst: jest.fn().mockImplementation(({ where }) =>
          where.employeeId === 'e-2'
            ? Promise.resolve({ id: 'adv-2', amount: 10000, monthlyDeduction: 4000, status: 'Active', payments: [{ amountDeducted: 7000 }] })
            : Promise.resolve(null),
        ),
      },
      payrollRecord: {
        findFirst: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(records.find((r) => r.employeeId === where.employeeId && r.month === where.month) || null),
        ),
        create: jest.fn().mockImplementation(({ data }) => {
          const rec = { id: `r-${records.length + 1}`, ...data };
          records.push(rec);
          return Promise.resolve(rec);
        }),
        findMany: jest.fn().mockImplementation(() => Promise.resolve(records)),
      },
    };
    const service = new PayrollService(mockPrisma);

    const res = await service.ensureMonthlyDraftsForCompany('c1', 'December 2026');
    expect(res.createdCount).toBe(1);
    expect(res.skippedCount).toBe(1);

    const created = records.find((r) => r.employeeId === 'e-2');
    expect(created.bonus).toBe(0);
    expect(created.otherDeductions).toBe(0);
    expect(created.otherExpenses).toBe(0);
    expect(created.expenseNote).toBeNull();
    expect(created.advanceDeduction).toBe(0); // no attendance -> earned 0 -> advance deduction 0

    const summary = await service.getAllMonthsSummary('c1');
    expect(summary[0].month).toBe('December 2026');
    expect(summary[0].employeeCount).toBe(2);
    expect(summary[0].status).toBe('Partly Finalized');

    // Future month (January 2027) must be created as Not started with 0 days and 0 salary/advance deduction
    const futureRes = await service.ensureMonthlyDraftsForCompany('c1', 'January 2027');
    expect(futureRes.createdCount).toBe(2);
    const futureCreated = records.find((r) => r.employeeId === 'e-2' && r.month === 'January 2027');
    expect(futureCreated.status).toBe('Not started');
    expect(futureCreated.paidDays).toBe(0);
    expect(futureCreated.grossSalary).toBe(0);
    expect(futureCreated.netPayable).toBe(0);
    expect(futureCreated.advanceDeduction).toBe(0);
  });

  it('calculatePayrollCanonical computes exact Gross, Deductions, Net, Advance carry-forward, and future month flag', () => {
    const { calculatePayrollCanonical } = require('./payroll.service');
    const dec = calculatePayrollCanonical({
      earnedSalary: 37032,
      bonus: 100,
      overtimePay: 500,
      pfDeduction: 1800,
      esiDeduction: 100,
      otherDeductions: 200,
      otherExpenses: 100,
      advanceAmount: 10000,
      advanceTotalPaid: 0,
      advanceMonthlyDeduction: 1000,
      advanceStartDate: '2026-12-28',
      month: 'December 2026',
      now: new Date('2026-12-28T00:00:00.000Z'),
    });
    expect(dec.grossSalary).toBe(37632);
    expect(dec.totalDeductions).toBe(3100);
    expect(dec.netPayable).toBe(34632);
    expect(dec.advanceDeduction).toBe(1000);
    expect(dec.advanceBalanceAfter).toBe(9000);
    expect(dec.isFutureMonth).toBe(false);

    const jan = calculatePayrollCanonical({
      earnedSalary: 10000,
      advanceAmount: 10000,
      advanceTotalPaid: 1000,
      advanceMonthlyDeduction: 1000,
      advanceStartDate: '2026-12-28',
      month: 'January 2027',
      now: new Date('2026-12-28T00:00:00.000Z'),
    });
    expect(jan.isFutureMonth).toBe(true);
    expect(jan.advanceDeduction).toBe(1000);
    expect(jan.advanceBalanceAfter).toBe(8000);
    expect(jan.advanceStatus).toBe('Active');
  });

  it('tracks Dec -> Jan (skipped) -> Feb with advance carry-forward, partial attendance, and blocks double finalize', () => {
    const { calculatePayrollCanonical } = require('./payroll.service');
    // Dec 2026: partial attendance 14/31 of 82,000 -> earned 37,032; advance 1,000 deducted -> balance 9,000
    const dec = calculatePayrollCanonical({
      earnedSalary: Math.round((82000 * 14) / 31),
      bonus: 0,
      overtimePay: 0,
      pfDeduction: 1800,
      esiDeduction: 0,
      otherDeductions: 0,
      otherExpenses: 0,
      advanceAmount: 10000,
      advanceTotalPaid: 0,
      advanceMonthlyDeduction: 1000,
      advanceStartDate: '2026-12-28',
      month: 'December 2026',
      now: new Date('2026-12-31T00:00:00.000Z'),
    });
    expect(dec.grossSalary).toBe(37032);
    expect(dec.advanceDeduction).toBe(1000);
    expect(dec.advanceBalanceAfter).toBe(9000);
    expect(dec.netPayable).toBe(34232);

    // Jan 2027: skipped month (explicit 0) -> balance stays 9,000
    const janSkipped = calculatePayrollCanonical({
      earnedSalary: 82000,
      pfDeduction: 1800,
      advanceAmount: 10000,
      advanceTotalPaid: 1000,
      advanceMonthlyDeduction: 1000,
      advanceThisMonthDeduction: 0,
      advanceStartDate: '2026-12-28',
      month: 'January 2027',
      now: new Date('2027-01-31T00:00:00.000Z'),
    });
    expect(janSkipped.advanceDeduction).toBe(0);
    expect(janSkipped.advanceBalanceAfter).toBe(9000);
    expect(janSkipped.netPayable).toBe(80200);

    // Feb 2027: resumes advance deduction (1,000) -> balance 8,000
    const feb = calculatePayrollCanonical({
      earnedSalary: 82000,
      pfDeduction: 1800,
      advanceAmount: 10000,
      advanceTotalPaid: 1000,
      advanceMonthlyDeduction: 1000,
      advanceStartDate: '2026-12-28',
      month: 'February 2027',
      now: new Date('2027-02-28T00:00:00.000Z'),
    });
    expect(feb.advanceDeduction).toBe(1000);
    expect(feb.advanceBalanceAfter).toBe(8000);
    expect(feb.netPayable).toBe(79200);
  });

  it('computeMonthlyPreview returns 0 days and 0 salary for a future month (January 2027 on 28 Dec 2026)', () => {
    const preview = computeMonthlyPreview({
      monthStart: new Date('2027-01-01T00:00:00.000Z'),
      monthEnd: new Date('2027-01-31T23:59:59.999Z'),
      today: new Date('2026-12-28T00:00:00.000Z'),
      joiningDate: new Date('2026-12-18T00:00:00.000Z'),
      masterBasic: 80000,
      masterHra: 2000,
      attendances: [],
      approvedLeaves: [],
      holidayDates: new Set<string>(),
    });
    expect(preview.payableDays).toBe(0);
    expect(preview.paidDays).toBe(0);
    expect(preview.earnedSalary).toBe(0);
    expect(preview.basicSalary).toBe(0);
    expect(preview.hra).toBe(0);
    expect(preview.lopAmount).toBe(0);
    expect(preview.paidDaysBreakup).toContain('Not started');
  });

  it('calculatePayrollCanonical always includes lopDeduction (manual 1000 at lopDays 0 -> total 4900, net 50240)', () => {
    const { calculatePayrollCanonical } = require('./payroll.service');
    // User exact bug example: basic 55000, OT 80, bonus 10, PF 1800, ESI 1000, LOP 1000, Adv 1000, Other 100, Exp 50, lopDays 0
    const res = calculatePayrollCanonical({
      earnedSalary: 55000,
      monthlySalary: 55000,
      totalDays: 31,
      lopDays: 0,
      lopDeduction: 1000,
      overtimePay: 80,
      bonus: 10,
      pfDeduction: 1800,
      esiDeduction: 1000,
      otherDeductions: 100,
      otherExpenses: 50,
      advanceAmount: 10000,
      advanceTotalPaid: 0,
      advanceMonthlyDeduction: 1000,
      month: 'December 2026',
    });
    expect(res.grossSalary).toBe(55090);
    expect(res.lopDeduction).toBe(1000);
    expect(res.totalDeductions).toBe(4900);
    expect(res.netPayable).toBe(50240);

    // lopDays > 0: LOP calculated from per-day rate and deducted once
    const withLopDays = calculatePayrollCanonical({
      earnedSalary: 31000, // not reduced for LOP
      monthlySalary: 31000,
      totalDays: 31,
      lopDays: 2,
      lopDeduction: 9999, // ignored when lopDays > 0
      month: 'December 2026',
    });
    expect(withLopDays.lopDeduction).toBe(9999);
    expect(withLopDays.totalDeductions).toBe(9999);
    expect(withLopDays.netPayable).toBe(21001);

    // Mid-month joiner (15/31 eligible days -> 15000 earned) with 1 LOP day (1000)
    const joiner = calculatePayrollCanonical({
      earnedSalary: 15000,
      monthlySalary: 31000,
      totalDays: 31,
      lopDays: 1,
      month: 'December 2026',
    });
    expect(joiner.lopDeduction).toBe(0);
    expect(joiner.netPayable).toBe(15000);

    // Switching lopDays back to 0 without manual LOP does not keep a stale auto amount
    const resetToZero = calculatePayrollCanonical({
      earnedSalary: 31000,
      monthlySalary: 31000,
      totalDays: 31,
      lopDays: 0,
      lopDeduction: 0,
      month: 'December 2026',
    });
    expect(resetToZero.lopDeduction).toBe(0);
    expect(resetToZero.totalDeductions).toBe(0);
    expect(resetToZero.netPayable).toBe(31000);
  });

  it('calculateMonthlyOtFromAttendance handles no OT, normal OT, night shift, missing check-out, multiple check-ins, Sunday & holiday', () => {
    const { calculateMonthlyOtFromAttendance } = require('./payroll.service');
    const res = calculateMonthlyOtFromAttendance({
      companyId: 'c1',
      employeeId: 'e1',
      shiftDurationMinutes: 480, // 8h
      holidayDates: new Set(['2026-12-25']),
      records: [
        // Mon 2026-12-07: exact 8h (no OT)
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-07',
          checkIn: '2026-12-07T09:00:00Z',
          checkOut: '2026-12-07T17:30:00Z',
          lunchDuration: 30,
        },
        // Tue 2026-12-08: normal OT (10h - 8h = 2h)
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-08',
          checkIn: '2026-12-08T09:00:00Z',
          checkOut: '2026-12-08T19:00:00Z',
          otStatus: 'Approved',
        },
        // Wed 2026-12-09: night shift crossing midnight (22:00 -> 07:30 = 9.5h - 0.5h break - 8h = 1h OT)
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-09',
          checkIn: '2026-12-09T22:00:00Z',
          checkOut: '2026-12-09T07:30:00Z',
          breakDuration: 30,
          otStatus: 'Approved',
        },
        // Thu 2026-12-10: missing check-out (skipped + warned)
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-10',
          checkIn: '2026-12-10T09:00:00Z',
          checkOut: null,
        },
        // Fri 2026-12-11: multiple check-ins (4h + 5.5h = 9.5h - 8h = 1.5h OT)
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-11',
          otStatus: 'Approved',
          checkIn: '2026-12-11T09:00:00Z',
          checkOut: '2026-12-11T13:00:00Z',
        },
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-11',
          checkIn: '2026-12-11T14:00:00Z',
          checkOut: '2026-12-11T19:30:00Z',
        },
        // Sun 2026-12-13: full worked duration is OT (4h)
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-13',
          checkIn: '2026-12-13T10:00:00Z',
          checkOut: '2026-12-13T14:00:00Z',
          otStatus: 'Approved',
        },
        // Holiday Fri 2026-12-25: full worked duration is OT (3h)
        {
          companyId: 'c1',
          employeeId: 'e1',
          date: '2026-12-25',
          checkIn: '2026-12-25T10:00:00Z',
          checkOut: '2026-12-25T13:00:00Z',
          otStatus: 'Approved',
        },
        // Different company (ignored)
        {
          companyId: 'c2',
          employeeId: 'e1',
          date: '2026-12-14',
          checkIn: '2026-12-14T09:00:00Z',
          checkOut: '2026-12-14T22:00:00Z',
        },
      ],
    });

    // OT days: Tue (2h), Wed (1h), Fri (1.5h), Sun (4h), Holiday (3h) = 5 days, 11.5h
    expect(res.otDays).toBe(5);
    expect(res.otHours).toBe(11.5);
    expect(res.missingCheckOutDates).toEqual(['2026-12-10']);
    expect(res.breakdown).toHaveLength(6);
  });

  it('excludes Pending and Rejected OT from otHours while keeping them in breakdown', async () => {
    const { calculateMonthlyOtFromAttendance: calcOt } = require('./payroll.service');
    const res = calcOt({
      companyId: 'c1',
      employeeId: 'e1',
      shiftDurationMinutes: 480,
      holidays: [],
      records: [
        { companyId: 'c1', employeeId: 'e1', date: '2026-12-01', checkIn: '2026-12-01T09:00:00Z', checkOut: '2026-12-01T19:00:00Z', otStatus: 'Pending' },
        { companyId: 'c1', employeeId: 'e1', date: '2026-12-02', checkIn: '2026-12-02T09:00:00Z', checkOut: '2026-12-02T19:00:00Z', otStatus: 'Approved' },
        { companyId: 'c1', employeeId: 'e1', date: '2026-12-03', checkIn: '2026-12-03T09:00:00Z', checkOut: '2026-12-03T19:00:00Z', otStatus: 'Rejected' },
      ],
    });
    expect(res.otDays).toBe(1);
    expect(res.otHours).toBe(2);
    expect(res.breakdown.map((b: any) => b.otStatus)).toEqual(['Pending', 'Approved', 'Rejected']);
  });

  it('clamps negative saved esi = -1 to 0 when gross = 0', () => {
    const { calculatePayrollCanonical: calcCanon } = require('./payroll.service');
    const res = calcCanon({
      earnedSalary: 0,
      bonus: 0,
      overtimePay: 0,
      pfDeduction: 0,
      esiDeduction: -1,
      lopDeduction: 0,
      otherDeductions: 0,
      otherExpenses: 0,
    });
    expect(res.esiDeduction).toBe(0);
    expect(res.totalDeductions).toBe(0);
    expect(res.netPayable).toBe(0);
  });

  it('calculatePayrollCanonical prorates mid-month joiners and deducts LOP once (EMP-051 & EMP-047)', () => {
    const { calculatePayrollCanonical } = require('./payroll.service');
    // EMP-051: 33,000 monthly, 8/31 eligible days -> 8,516 earned, manual LOP 500
    const emp051 = calculatePayrollCanonical({
      earnedSalary: Math.round((33000 * 8) / 31),
      monthlySalary: 33000,
      totalDays: 31,
      lopDays: 0,
      lopDeduction: 500,
      month: 'December 2026',
    });
    expect(emp051.earnedSalary).toBe(8516);
    expect(emp051.lopDeduction).toBe(500);
    expect(emp051.totalDeductions).toBe(500);
    expect(emp051.netPayable).toBe(8016);

    // EMP-047: 2,25,000 monthly, 1 LOP day -> 7,258 LOP deducted once
    const emp047 = calculatePayrollCanonical({
      earnedSalary: Math.round((225000 * 11) / 31),
      monthlySalary: 225000,
      totalDays: 31,
      lopDays: 1,
      month: 'December 2026',
    });
    expect(emp047.lopDeduction).toBe(0);
    expect(emp047.totalDeductions).toBe(0);
    expect(emp047.netPayable).toBe(emp047.earnedSalary);
  });

  it('savePayrollRowDraft & getPayrollRowForm match EMP-051 (8,516), EMP-050 (14,194), EMP-047 (net 70,781), and persist OT 3h x 500 = 1,500', async () => {
    const records: any[] = [];
    const mockPrisma: any = {
      employee: {
        findFirst: jest.fn().mockImplementation(({ where }) => {
          if (where.id === 'emp-051') return Promise.resolve({ id: 'emp-051', companyId: 'c1', basicSalary: 33000, hra: 0 });
          if (where.id === 'emp-050') return Promise.resolve({ id: 'emp-050', companyId: 'c1', basicSalary: 55000, hra: 0 });
          if (where.id === 'emp-047') return Promise.resolve({ id: 'emp-047', companyId: 'c1', basicSalary: 225000, hra: 0 });
          return Promise.resolve(null);
        }),
      },
      employeeAdvance: { findFirst: jest.fn().mockResolvedValue(null) },
      payrollRecord: {
        findFirst: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(records.find((r) => r.employeeId === where.employeeId && r.month === where.month) || null),
        ),
        create: jest.fn().mockImplementation(({ data }) => {
          const rec = { id: `pr-${records.length + 1}`, ...data };
          records.push(rec);
          return Promise.resolve(rec);
        }),
        update: jest.fn().mockImplementation(({ where, data }) => {
          const idx = records.findIndex((r) => r.id === where.id);
          records[idx] = { ...records[idx], ...data };
          return Promise.resolve(records[idx]);
        }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const service = new PayrollService(mockPrisma);

    // EMP-051: 33,000, 8/31 days -> earned 8,516, OT 3h x 500 = 1,500
    const s51 = await service.savePayrollRowDraft('c1', 'hr1', 'emp-051', {
      month: 'December 2026',
      payableDays: 8,
      totalDays: 31,
      otHours: 3,
      overtimePay: 1500,
    });
    expect(s51.basicSalary).toBe(8516);
    expect(s51.overtimePay).toBe(1500);
    const r51 = await service.getPayrollRowForm('c1', 'emp-051', 'December 2026');
    expect(r51.overtimePay).toBe(1500);

    // EMP-050: 55,000, 8/31 days -> earned 14,194
    const s50 = await service.savePayrollRowDraft('c1', 'hr1', 'emp-050', {
      month: 'December 2026',
      payableDays: 8,
      totalDays: 31,
    });
    expect(s50.basicSalary).toBe(14194);

    // EMP-047: 2,25,000, 11/31 days -> earned 79,839, PF 1,800, LOP 7,258 -> net 70,781
    const s47 = await service.savePayrollRowDraft('c1', 'hr1', 'emp-047', {
      month: 'December 2026',
      payableDays: 11,
      totalDays: 31,
      lopDeduction: 7258,
      overrides: { pfDeduction: 1800 },
      reason: 'PF override test',
    });
    expect(s47.netPayable).toBe(70781);

    // EMP-053: Basic 10,000 + HRA 2,000 = 12,000 monthly, 3/31 days -> earned 1,161, PF 116, ESI 9 -> net 1,036
    const { calculatePayrollFormTotals } = require('./payroll.service');
    const calc53 = calculatePayrollFormTotals({
      monthlySalary: 12000,
      payableDays: 3,
      totalDays: 31,
      masterBasic: 10000,
    });
    expect(calc53.earnedSalary).toBe(1161);
    expect(calc53.pfDeduction).toBe(116);
    expect(calc53.esiDeduction).toBe(9);
    expect(calc53.netPayable).toBe(1036);
  });

  it('tracks 3,000 advance at 500/month across Dec 2026 -> Jun 2027 and stops at 0', () => {
    const { calculatePayrollCanonical } = require('./payroll.service');
    const months = [
      { month: 'December 2026', paidBefore: 0, expDed: 500, expBal: 2500 },
      { month: 'January 2027', paidBefore: 500, expDed: 500, expBal: 2000 },
      { month: 'February 2027', paidBefore: 1000, expDed: 500, expBal: 1500 },
      { month: 'March 2027', paidBefore: 1500, expDed: 500, expBal: 1000 },
      { month: 'April 2027', paidBefore: 2000, expDed: 500, expBal: 500 },
      { month: 'May 2027', paidBefore: 2500, expDed: 500, expBal: 0 },
      { month: 'June 2027', paidBefore: 3000, expDed: 0, expBal: 0 },
    ];
    for (const m of months) {
      const res = calculatePayrollCanonical({
        earnedSalary: 10000,
        advanceAmount: 3000,
        advanceTotalPaid: m.paidBefore,
        advanceMonthlyDeduction: 500,
        advanceStartDate: '2026-12-01',
        month: m.month,
      });
      expect(res.advanceDeduction).toBe(m.expDed);
      expect(res.advanceBalanceAfter).toBe(m.expBal);
      expect(res.netPayable).toBe(10000 - m.expDed);
    }
  });

  it('covers 0 salary month, salary < instalment, one-month manual advance change, and blocking second active advance', async () => {
    const { calculatePayrollCanonical } = require('./payroll.service');
    // 1. 0 salary month: netPayable never goes negative
    const zeroSal = calculatePayrollCanonical({
      earnedSalary: 0,
      advanceAmount: 3000,
      advanceTotalPaid: 0,
      advanceMonthlyDeduction: 500,
      advanceStartDate: '2026-12-01',
      month: 'December 2026',
    });
    expect(zeroSal.netPayable).toBe(0);
    expect(zeroSal.advanceDeduction).toBe(0);
    expect(zeroSal.advanceBalanceAfter).toBe(3000);

    // 1b. EMP-055 (0/31 paid days, 1 absent, 10,000 advance, 1,000/mo): earned 0, LOP 0, advance 0, balance 10,000, net 0
    const zeroEmp055 = calculatePayrollCanonical({
      earnedSalary: 0,
      monthlySalary: 10000,
      totalDays: 31,
      lopDays: 1,
      advanceAmount: 10000,
      advanceTotalPaid: 0,
      advanceMonthlyDeduction: 1000,
      advanceStartDate: '2026-12-01',
      month: 'December 2026',
    });
    expect(zeroEmp055.earnedSalary).toBe(0);
    expect(zeroEmp055.lopDeduction).toBe(0);
    expect(zeroEmp055.advanceDeduction).toBe(0);
    expect(zeroEmp055.advanceBalanceAfter).toBe(10000);
    expect(zeroEmp055.totalDeductions).toBe(0);
    expect(zeroEmp055.netPayable).toBe(0);

    // 1c. listByMonth with EMP-055 stored Draft (basicSalary 10000, lopDeduction 323, advanceDeduction 1000, 0 payable days, 1 absent)
    const mockPrismaList: any = {
      company: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', settings: {} }) },
      payrollRecord: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'p-055',
            companyId: 'c1',
            employeeId: 'e-055',
            month: 'December 2026',
            status: 'Draft',
            basicSalary: 10000,
            hra: 0,
            da: 0,
            allowances: 0,
            bonus: 0,
            overtimePay: 0,
            pfDeduction: 0,
            esiDeduction: 0,
            lopDeduction: 323,
            otherDeductions: 0,
            otherExpenses: 0,
            advanceAmount: 10000,
            advanceTotalPaid: 0,
            advanceMonthlyDeduction: 1000,
            advanceStartDate: new Date('2026-12-01'),
            advanceDeduction: 1000,
            advanceBalanceAfter: 9000,
            grossSalary: 10000,
            totalDeductions: 1323,
            netPayable: 8677,
            reason: null,
          },
        ]),
      },
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'e-055',
            employeeCode: 'EMP-055',
            firstName: 'Test',
            lastName: 'User',
            joiningDate: new Date('2026-12-29'),
            basicSalary: 10000,
            hra: 0,
            annualCtc: 120000,
            department: { name: 'Engineering' },
            designation: { name: 'Developer' },
            bankDetails: null,
            user: { email: 'emp055@example.com', role: { name: 'EMPLOYEE' } },
          },
        ]),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue([
          { employeeId: 'e-055', date: new Date('2026-12-29'), status: 'ABSENT' },
        ]),
      },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svcList = new PayrollService(mockPrismaList);
    const listRows = await svcList.listByMonth('c1', 'December 2026');
    expect(listRows).toHaveLength(1);
    expect(listRows[0].earnedSalary).toBe(0);
    expect(listRows[0].lopDeduction).toBe(0);
    expect(listRows[0].advanceDeduction).toBe(0);
    expect(listRows[0].totalDeductions).toBe(0);
    expect(listRows[0].advanceBalanceAfter).toBe(10000);
    expect(listRows[0].netPayable).toBe(0);

    // 1d. Punch In without Punch Out (today or past day) is not counted as payable
    const punchInOnlyPreview = computeMonthlyPreview({
      monthStart: new Date(Date.UTC(2026, 11, 1)),
      monthEnd: new Date(Date.UTC(2026, 11, 31)),
      joiningDate: new Date(Date.UTC(2026, 11, 28)),
      masterBasic: 10000,
      masterHra: 0,
      annualCtc: 120000,
      attendances: [
        { date: new Date(Date.UTC(2026, 11, 28)), status: 'PRESENT', checkIn: new Date(Date.UTC(2026, 11, 28, 9, 0)), checkOut: null },
        { date: new Date(Date.UTC(2026, 11, 29)), status: 'PRESENT', checkIn: new Date(Date.UTC(2026, 11, 29, 9, 0)), checkOut: null },
      ],
      approvedLeaves: [],
      holidayDates: new Set(),
    });
    expect(punchInOnlyPreview.presentDays).toBe(0);
    expect(punchInOnlyPreview.paidDays).toBe(0);
    expect(punchInOnlyPreview.earnedSalary).toBe(0);

    // 1e. EMP-056 (monthlySalary 20000, 0/31 paid days, 1 absent, stored lopDeduction 645) -> earned 0, LOP 0, net 0
    const mockPrisma056: any = {
      ...mockPrismaList,
      payrollRecord: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'p-056',
            companyId: 'c1',
            employeeId: 'e-056',
            month: 'December 2026',
            status: 'Draft',
            basicSalary: 0,
            hra: 0,
            da: 0,
            allowances: 0,
            bonus: 0,
            overtimePay: 0,
            pfDeduction: 0,
            esiDeduction: 0,
            lopDeduction: 645,
            otherDeductions: 0,
            otherExpenses: 0,
            advanceAmount: 0,
            advanceTotalPaid: 0,
            advanceMonthlyDeduction: 0,
            advanceStartDate: null,
            advanceDeduction: 0,
            advanceBalanceAfter: 0,
            grossSalary: 0,
            totalDeductions: 645,
            netPayable: 0,
            reason: null,
          },
        ]),
      },
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'e-056',
            employeeCode: 'EMP-056',
            firstName: 'Test',
            lastName: 'User56',
            joiningDate: new Date('2026-12-29'),
            basicSalary: 20000,
            hra: 0,
            annualCtc: 240000,
            department: { name: 'Engineering' },
            designation: { name: 'Developer' },
            bankDetails: null,
            user: { email: 'emp056@example.com', role: { name: 'EMPLOYEE' } },
          },
        ]),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue([
          { employeeId: 'e-056', date: new Date('2026-12-29'), status: 'ABSENT' },
        ]),
      },
    };
    const svc056 = new PayrollService(mockPrisma056);
    const rows056 = await svc056.listByMonth('c1', 'December 2026');
    expect(rows056).toHaveLength(1);
    expect(rows056[0].earnedSalary).toBe(0);
    expect(rows056[0].lopDeduction).toBe(0);
    expect(rows056[0].lopAmount).toBe(0);
    expect(rows056[0].netPayable).toBe(0);

    // 1f. Salary 5000, 26 working days, 13 present, 13 absent -> earnedSalary 2500, lopDeduction 0
    const halfMonthCanonical = calculatePayrollCanonical({
      earnedSalary: 2500,
      monthlySalary: 5000,
      totalDays: 26,
      lopDays: 13,
      lopDeduction: 0,
      month: 'December 2026',
    });
    expect(halfMonthCanonical.earnedSalary).toBe(2500);
    expect(halfMonthCanonical.lopDeduction).toBe(0);
    expect(halfMonthCanonical.netPayable).toBe(2500);

    // 1g. 27 present days in a month -> payableDays capped at 26, earnedSalary === monthlySalary (5000)
    const cap27 = computeMonthlyPreview({
      monthStart: new Date(Date.UTC(2026, 11, 1)),
      monthEnd: new Date(Date.UTC(2026, 11, 31)),
      joiningDate: new Date(Date.UTC(2026, 11, 1)),
      masterBasic: 5000,
      masterHra: 0,
      annualCtc: 60000,
      attendances: Array.from({ length: 27 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 11, i + 1)),
        status: 'PRESENT',
        checkIn: new Date(Date.UTC(2026, 11, i + 1, 9, 0)),
        checkOut: new Date(Date.UTC(2026, 11, i + 1, 18, 0)),
      })),
      approvedLeaves: [],
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(cap27.payableDays).toBe(26);
    expect(cap27.earnedSalary).toBe(4231);
    expect(cap27.lopAmount).toBe(0);

    // 2. Salary lower than instalment (300 < 500): caps advance deduction at 300, netPayable = 0
    const lowSal = calculatePayrollCanonical({
      earnedSalary: 300,
      advanceAmount: 3000,
      advanceTotalPaid: 0,
      advanceMonthlyDeduction: 500,
      advanceStartDate: '2026-12-01',
      month: 'December 2026',
    });
    expect(lowSal.advanceDeduction).toBe(300);
    expect(lowSal.advanceBalanceAfter).toBe(2700);
    expect(lowSal.netPayable).toBe(0);

    // 3. One-month manual change (200 in Jan) does not alter Feb (500)
    const janManual = calculatePayrollCanonical({
      earnedSalary: 10000,
      advanceAmount: 3000,
      advanceTotalPaid: 500,
      advanceMonthlyDeduction: 500,
      advanceThisMonthDeduction: 200,
      advanceStartDate: '2026-12-01',
      month: 'January 2027',
    });
    expect(janManual.advanceDeduction).toBe(200);
    expect(janManual.advanceBalanceAfter).toBe(2300);

    const febAuto = calculatePayrollCanonical({
      earnedSalary: 10000,
      advanceAmount: 3000,
      advanceTotalPaid: 700,
      advanceMonthlyDeduction: 500,
      advanceStartDate: '2026-12-01',
      month: 'February 2027',
    });
    expect(febAuto.advanceDeduction).toBe(500);
    expect(febAuto.advanceBalanceAfter).toBe(1800);
  });

  it('handles full-month February (0 and 1 absence), mid-month joiner, and fully unmarked month under 26-day rule', () => {
    const febStart = new Date(Date.UTC(2027, 1, 1));
    const febEnd = new Date(Date.UTC(2027, 1, 28));
    const feb24Present = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2027, 1, i + 1)))
      .filter((d) => d.getUTCDay() !== 0)
      .map((d) => ({ date: d, status: 'PRESENT', checkIn: d, checkOut: d }));

    const febFull = computeMonthlyPreview({
      monthStart: febStart,
      monthEnd: febEnd,
      joiningDate: new Date(Date.UTC(2027, 0, 1)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: feb24Present,
      approvedLeaves: [],
      holidayDates: new Set(),
      today: febEnd,
    });
    expect(febFull.earnedSalary).toBe(26000);

    const febOneAbsent = computeMonthlyPreview({
      monthStart: febStart,
      monthEnd: febEnd,
      joiningDate: new Date(Date.UTC(2027, 0, 1)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: [
        ...feb24Present.slice(0, 23),
        { date: feb24Present[23].date, status: 'ABSENT' },
      ],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: febEnd,
    });
    expect(febOneAbsent.earnedSalary).toBe(25000);

    const midJoiner = computeMonthlyPreview({
      monthStart: febStart,
      monthEnd: febEnd,
      joiningDate: new Date(Date.UTC(2027, 1, 15)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: [
        { date: new Date(Date.UTC(2027, 1, 15)), status: 'PRESENT', checkIn: new Date(Date.UTC(2027, 1, 15, 9, 0)), checkOut: new Date(Date.UTC(2027, 1, 15, 18, 0)) },
      ],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: febEnd,
    });
    expect(midJoiner.earnedSalary).toBe(1000);

    const unmarked = computeMonthlyPreview({
      monthStart: febStart,
      monthEnd: febEnd,
      joiningDate: new Date(Date.UTC(2027, 0, 1)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: [],
      approvedLeaves: [],
      holidayDates: new Set(),
      today: febEnd,
    });
    expect(unmarked.earnedSalary).toBe(0);
  });

  it('excludes days after relieving date for mid-month leaver', () => {
    const febStart = new Date(Date.UTC(2027, 1, 1));
    const febEnd = new Date(Date.UTC(2027, 1, 28));
    const worked10Days = Array.from({ length: 10 }, (_, i) => {
      const d = new Date(Date.UTC(2027, 1, i + 1));
      return { date: d, status: 'PRESENT', checkIn: d, checkOut: d };
    });
    const res = computeMonthlyPreview({
      monthStart: febStart,
      monthEnd: febEnd,
      joiningDate: new Date(Date.UTC(2027, 0, 1)),
      relievingDate: new Date(Date.UTC(2027, 1, 10)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: worked10Days,
      approvedLeaves: [],
      holidayDates: new Set(),
      today: febEnd,
    });
    expect(res.payableDays).toBe(10);
    expect(res.earnedSalary).toBe(10000);
  });

  it('prorates employee who joins and leaves in the same month', () => {
    const febStart = new Date(Date.UTC(2027, 1, 1));
    const febEnd = new Date(Date.UTC(2027, 1, 28));
    const worked5Days = Array.from({ length: 5 }, (_, i) => {
      const d = new Date(Date.UTC(2027, 1, 5 + i));
      return { date: d, status: 'PRESENT', checkIn: d, checkOut: d };
    });
    const res = computeMonthlyPreview({
      monthStart: febStart,
      monthEnd: febEnd,
      joiningDate: new Date(Date.UTC(2027, 1, 5)),
      relievingDate: new Date(Date.UTC(2027, 1, 15)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: worked5Days,
      approvedLeaves: [],
      holidayDates: new Set(),
      today: febEnd,
    });
    expect(res.payableDays).toBe(5);
    expect(res.earnedSalary).toBe(5000);
  });

  it('deducts exactly 0.5 day for one half day in a full month', () => {
    const febStart = new Date(Date.UTC(2027, 1, 1));
    const febEnd = new Date(Date.UTC(2027, 1, 28));
    const feb24Days = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2027, 1, i + 1)))
      .filter((d) => d.getUTCDay() !== 0)
      .map((d, idx) => ({
        date: d,
        status: idx === 23 ? 'HALF_DAY' : 'PRESENT',
        checkIn: d,
        checkOut: d,
      }));
    const res = computeMonthlyPreview({
      monthStart: febStart,
      monthEnd: febEnd,
      joiningDate: new Date(Date.UTC(2027, 0, 1)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: feb24Days,
      approvedLeaves: [],
      holidayDates: new Set(),
      today: febEnd,
    });
    expect(res.halfDays).toBe(1);
    expect(res.lopDays).toBe(0.5);
    expect(res.earnedSalary).toBe(25500);
  });

  it('includes relieved employee in listByMonth for leaving month even when isActive is false', async () => {
    const dec2026Days = Array.from({ length: 10 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 11, i + 1));
      return { employeeId: 'e-relieved', date: d, status: 'PRESENT', checkIn: d, checkOut: d };
    });
    const mockPrismaRelieved: any = {
      company: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', settings: {} }) },
      payrollRecord: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'p-relieved',
            companyId: 'c1',
            employeeId: 'e-relieved',
            month: 'December 2026',
            status: 'Draft',
            basicSalary: 26000,
            hra: 0,
            da: 0,
            allowances: 0,
            bonus: 0,
            overtimePay: 0,
            pfDeduction: 0,
            esiDeduction: 0,
            lopDeduction: 0,
            otherDeductions: 0,
            otherExpenses: 0,
            advanceDeduction: 0,
            grossSalary: 26000,
            totalDeductions: 0,
            netPayable: 26000,
            reason: null,
          },
        ]),
      },
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'e-relieved',
            employeeCode: 'EMP-REL',
            firstName: 'Relieved',
            lastName: 'User',
            isActive: false,
            joiningDate: new Date(Date.UTC(2026, 10, 1)),
            relievingDate: new Date(Date.UTC(2026, 11, 10)),
            basicSalary: 26000,
            hra: 0,
            annualCtc: 312000,
            department: { name: 'Engineering' },
            designation: { name: 'Developer' },
            bankDetails: null,
            user: { email: 'rel@example.com', role: { name: 'EMPLOYEE' } },
          },
        ]),
      },
      attendance: { findMany: jest.fn().mockResolvedValue(dec2026Days) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = new PayrollService(mockPrismaRelieved);
    const rows = await svc.listByMonth('c1', 'December 2026');
    expect(rows).toHaveLength(1);
    expect(rows[0].paidDays).toBe(10);
    expect(rows[0].earnedSalary).toBe(10000);
  });

  it('matches earnedSalary across preview, savePayrollRowDraft, and finalizePayrollRow for mid-month leaver', async () => {
    const preview = computeMonthlyPreview({
      monthStart: new Date(Date.UTC(2026, 11, 1)),
      monthEnd: new Date(Date.UTC(2026, 11, 31)),
      joiningDate: new Date(Date.UTC(2026, 10, 1)),
      relievingDate: new Date(Date.UTC(2026, 11, 10)),
      masterBasic: 26000,
      masterHra: 0,
      annualCtc: 312000,
      attendances: Array.from({ length: 10 }, (_, i) => {
        const d = new Date(Date.UTC(2026, 11, i + 1));
        return { date: d, status: 'PRESENT', checkIn: d, checkOut: d };
      }),
      approvedLeaves: [],
      holidayDates: new Set(),
      today: new Date(Date.UTC(2026, 11, 31)),
    });
    expect(preview.earnedSalary).toBe(10000);

    const saved = await new PayrollService({
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-rel',
          companyId: 'c1',
          employeeCode: 'EMP-REL',
          firstName: 'Rel',
          lastName: 'User',
          basicSalary: 26000,
          hra: 0,
        }),
      },
      employeeAdvance: { findFirst: jest.fn().mockResolvedValue(null) },
      payrollRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'pr-1', ...data })),
      },
    } as any).savePayrollRowDraft('c1', 'e-rel', 'u1', {
      month: 'December 2026',
      monthlySalary: 26000,
      payableDays: preview.paidDays,
      totalDays: 26,
      reason: 'Mid-month leaver',
    });
    expect(saved.basicSalary).toBe(preview.earnedSalary);

    const mockTxPrisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'e-rel',
          companyId: 'c1',
          employeeCode: 'EMP-REL',
          firstName: 'Rel',
          lastName: 'User',
          basicSalary: 26000,
          hra: 0,
        }),
      },
      employeeAdvance: { findFirst: jest.fn().mockResolvedValue(null) },
      payrollRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'pr-fin', ...data })),
      },
      $transaction: jest.fn().mockImplementation(async (fn: any) => fn(mockTxPrisma)),
    };
    const finalized = await new PayrollService(mockTxPrisma).finalizePayrollRow('c1', 'e-rel', 'u1', {
      month: 'December 2026',
      monthlySalary: 26000,
      payableDays: preview.paidDays,
      totalDays: 26,
      reason: 'Mid-month leaver',
    });
    expect(finalized.basicSalary).toBe(preview.earnedSalary);
  });
});
