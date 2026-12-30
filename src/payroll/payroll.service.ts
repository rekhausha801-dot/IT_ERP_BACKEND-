import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePayrollDto, UpdatePayrollDto } from './dto/payroll.dto';
import {
  computeNewRegimeTds,
  computeRemainingFyMonths,
  computeTamilNaduPt,
  decryptBankAccount,
  detectBankWarnings,
  encryptBankAccount,
  maskAccountNumber,
  TamilNaduLocalBody,
  validateAccountNumber,
  validateAnnualCtc,
  validateBankNameMatchesIfsc,
  validateIfscCode,
} from './payroll-validation.util';

export const DEFAULT_PAYROLL_SETTINGS = {
  pfRate: 0.12,
  pfCeiling: 15000,
  pfCeilingEnabled: true,
  esiEmployeeRate: 0.0075,
  esiEmployerRate: 0.0325,
  esiCeiling: 21000,
  otMultiplier: 2,
  hoursPerDay: 8,
  ptConfigured: false,
  ptLocalBody: 'CHENNAI' as TamilNaduLocalBody,
  tdsConfigured: false,
  tdsRate: 0,
};

const PAID_LEAVE_TYPES = new Set(['CL', 'SL', 'EL', 'CASUAL LEAVE', 'SICK LEAVE', 'EARNED LEAVE', 'MATERNITY', 'PATERNITY', 'MATERNITY LEAVE', 'PATERNITY LEAVE', 'MATERNITY/PATERNITY']);
const UNPAID_LEAVE_TYPES = new Set(['LOP', 'LOSS OF PAY', 'UNPAID', 'UNPAID LEAVE']);

export interface ManualOverrideMeta {
  lopAmount?: { auto: number; edited: number };
  earnedSalary?: { auto: number; edited: number };
  pfDeduction?: { auto: number; edited: number };
  esiDeduction?: { auto: number; edited: number };
  reason: string;
  editedBy: string;
  editedAt: string;
}

const MANUAL_OVERRIDE_REGEX = /\[MANUAL_OVERRIDE:(\{[\s\S]*?\})\]/;

export function parseManualOverride(reason?: string | null): ManualOverrideMeta | null {
  if (!reason) return null;
  const m = String(reason).match(MANUAL_OVERRIDE_REGEX);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as ManualOverrideMeta;
  } catch {
    return null;
  }
}

export function stripManualOverrideTag(reason?: string | null): string {
  if (!reason) return '';
  return String(reason).replace(MANUAL_OVERRIDE_REGEX, '').replace(/\s+/g, ' ').trim();
}

export function attachManualOverrideTag(baseReason: string, meta: ManualOverrideMeta): string {
  const clean = stripManualOverrideTag(baseReason);
  return `${clean} [MANUAL_OVERRIDE:${JSON.stringify(meta)}]`.trim();
}

export interface PayrollFormCalcInput {
  monthlySalary: number;
  payableDays: number;
  totalDays: number;
  masterBasic?: number;
  bonus?: number;
  overtimePay?: number;
  lopDeduction?: number;
  otherDeductions?: number;
  otherExpenses?: number;
  advanceAmount?: number;
  advanceTotalPaid?: number;
  advanceMonthlyDeduction?: number;
  advanceThisMonthDeduction?: number;
  overrides?: {
    earnedSalary?: number;
    pfDeduction?: number;
    esiDeduction?: number;
  };
  pfRate?: number;
  pfCeiling?: number;
  esiRate?: number;
  esiCeiling?: number;
}

export function calculatePayrollFormTotals(input: PayrollFormCalcInput) {
  const pfRate = input.pfRate ?? 0.12;
  const pfCeiling = input.pfCeiling ?? 15000;
  const esiRate = input.esiRate ?? 0.0075;
  const esiCeiling = input.esiCeiling ?? 21000;

  const monthlySalary = Math.round(Number(input.monthlySalary || 0));
  const payableDays = Number(input.payableDays || 0);
  const totalDays = Number(input.totalDays || 31);
  const bonus = Math.round(Number(input.bonus || 0));
  const otherDeductions = Math.round(Number(input.otherDeductions || 0));
  const otherExpenses = Math.round(Number(input.otherExpenses || 0));

  const advanceAmount = Math.round(Number(input.advanceAmount || 0));
  const advanceTotalPaid = Math.round(Number(input.advanceTotalPaid || 0));
  const advanceBalanceBefore = Math.max(0, advanceAmount - advanceTotalPaid);
  const advMonthly = Math.round(Number(input.advanceMonthlyDeduction || 0));
  const thisMonthAdvanceDeduction =
    input.advanceThisMonthDeduction !== undefined && input.advanceThisMonthDeduction !== null
      ? Math.round(Number(input.advanceThisMonthDeduction))
      : Math.min(advMonthly, advanceBalanceBefore);

  if (monthlySalary < 0 || bonus < 0 || otherDeductions < 0 || otherExpenses < 0 || thisMonthAdvanceDeduction < 0) {
    throw new BadRequestException('Payroll values cannot be negative');
  }
  if (thisMonthAdvanceDeduction > advanceBalanceBefore) {
    throw new BadRequestException('Advance deduction cannot exceed the remaining balance');
  }

  const autoEarned = totalDays > 0 ? Math.round((monthlySalary * payableDays) / totalDays) : 0;
  const earnedSalary =
    input.overrides?.earnedSalary !== undefined
      ? Math.round(Number(input.overrides.earnedSalary))
      : autoEarned;

  const basicRatio = monthlySalary > 0 && input.masterBasic ? input.masterBasic / monthlySalary : 1;
  const pfWage = Math.min(Math.round(earnedSalary * basicRatio), pfCeiling);
  const autoPf = Math.round(pfWage * pfRate);
  const pfDeduction =
    input.overrides?.pfDeduction !== undefined
      ? Math.round(Number(input.overrides.pfDeduction))
      : autoPf;

  const autoEsi = monthlySalary > 0 && monthlySalary <= esiCeiling ? Math.ceil((earnedSalary + bonus) * esiRate) : 0;
  const esiDeduction =
    input.overrides?.esiDeduction !== undefined
      ? Math.round(Number(input.overrides.esiDeduction))
      : autoEsi;

  const lopDeduction = Math.round(Number(input.lopDeduction || 0));
  const overtimePay = Math.round(Number(input.overtimePay || 0));
  const canonical = calculatePayrollCanonical({
    earnedSalary,
    overtimePay,
    bonus,
    pfDeduction,
    esiDeduction,
    lopDeduction,
    otherDeductions,
    otherExpenses,
    advanceAmount,
    advanceTotalPaid,
    advanceMonthlyDeduction: advMonthly,
    advanceThisMonthDeduction: thisMonthAdvanceDeduction,
    month: 'December 2026',
  });
  const grossSalary = canonical.grossSalary;
  const totalDeductions = canonical.totalDeductions;
  const netPayable = earnedSalary + bonus + overtimePay - totalDeductions + otherExpenses;

  if (netPayable < 0) {
    throw new BadRequestException('Net Salary cannot be negative');
  }

  const advanceBalanceAfter = Math.max(0, advanceBalanceBefore - thisMonthAdvanceDeduction);
  const advanceStatus = advanceAmount <= 0 ? 'None' : advanceBalanceAfter === 0 ? 'Completed' : 'Active';
  const monthsRemaining = advMonthly > 0 && advanceBalanceAfter > 0 ? Math.ceil(advanceBalanceAfter / advMonthly) : 0;

  return {
    earnedSalary,
    pfDeduction,
    esiDeduction,
    grossSalary,
    totalDeductions,
    netPayable,
    thisMonthAdvanceDeduction,
    advanceBalanceBefore,
    advanceBalanceAfter,
    advanceTotalPaidAfter: advanceTotalPaid + thisMonthAdvanceDeduction,
    advanceStatus,
    monthsRemaining,
  };
}

export interface CanonicalPayrollInput {
  earnedSalary: number;
  monthlySalary?: number;
  totalDays?: number;
  lopDays?: number;
  lopDeduction?: number;
  bonus?: number;
  overtimePay?: number;
  pfDeduction?: number;
  esiDeduction?: number;
  otherDeductions?: number;
  otherExpenses?: number;
  advanceAmount?: number;
  advanceTotalPaid?: number;
  advanceMonthlyDeduction?: number;
  advanceThisMonthDeduction?: number | null;
  advanceStartDate?: Date | string | null;
  month: string;
  now?: Date;
}

export function calculatePayrollCanonical(input: CanonicalPayrollInput) {
  const now = input.now ?? new Date();
  const parsedMonth = new Date(`${input.month} 1`);
  const monthStart = !Number.isNaN(parsedMonth.getTime())
    ? new Date(Date.UTC(parsedMonth.getFullYear(), parsedMonth.getMonth(), 1))
    : null;
  const currentMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const isFutureMonth = Boolean(monthStart && monthStart.getTime() > currentMonthStart.getTime());

  const earnedSalary = Math.max(0, Math.round(Number(input.earnedSalary || 0)));
  const bonus = Math.round(Number(input.bonus || 0));
  const overtimePay = Math.round(Number(input.overtimePay || 0));
  const pfDeduction = Math.max(0, Math.round(Number(input.pfDeduction || 0)));
  const rawEsi = Math.max(0, Math.round(Number(input.esiDeduction || 0)));
  const esiDeduction = earnedSalary + bonus + overtimePay <= 0 ? 0 : rawEsi;
  const otherDeductions = Math.max(0, Math.round(Number(input.otherDeductions || 0)));
  const otherExpenses = Math.round(Number(input.otherExpenses || 0));

  const advAmt = Math.round(Number(input.advanceAmount || 0));
  const advPaid = Math.round(Number(input.advanceTotalPaid || 0));
  const advBalBefore = Math.max(0, advAmt - advPaid);
  const advMonthly = Math.round(Number(input.advanceMonthlyDeduction || 0));

  const advStartDate = input.advanceStartDate ? new Date(input.advanceStartDate) : null;
  const advStartMonth =
    advStartDate && !Number.isNaN(advStartDate.getTime())
      ? new Date(Date.UTC(advStartDate.getUTCFullYear(), advStartDate.getUTCMonth(), 1))
      : null;
  const advStarted = !advStartMonth || !monthStart || monthStart.getTime() >= advStartMonth.getTime();

  const rawAdvanceDeduction =
    advAmt > 0 && advBalBefore > 0 && advStarted
      ? input.advanceThisMonthDeduction !== undefined && input.advanceThisMonthDeduction !== null
        ? Math.min(advBalBefore, Math.max(0, Math.round(Number(input.advanceThisMonthDeduction))))
        : Math.min(advBalBefore, advMonthly)
      : 0;

  const lopDeduction = earnedSalary <= 0 ? 0 : Math.round(Number(input.lopDeduction || 0));

  const grossSalary = earnedSalary + bonus + overtimePay;
  const availableForAdvance = Math.max(
    0,
    grossSalary - (pfDeduction + esiDeduction + lopDeduction + otherDeductions) + otherExpenses,
  );
  const advanceDeduction = Math.min(rawAdvanceDeduction, availableForAdvance);
  const totalDeductions = pfDeduction + esiDeduction + lopDeduction + otherDeductions + advanceDeduction;
  const netPayable = Math.max(0, grossSalary - totalDeductions + otherExpenses);
  const advanceBalanceAfter = Math.max(0, advBalBefore - advanceDeduction);
  const advanceStatus = advAmt <= 0 ? 'None' : advanceBalanceAfter === 0 ? 'Completed' : 'Active';

  return {
    earnedSalary,
    lopDeduction,
    bonus,
    overtimePay,
    pfDeduction,
    esiDeduction,
    otherDeductions,
    otherExpenses,
    grossSalary,
    totalDeductions,
    netPayable,
    advanceAmount: advAmt,
    advanceTotalPaid: advPaid,
    advanceBalanceBefore: advBalBefore,
    advanceDeduction,
    advanceBalanceAfter,
    advanceStatus,
    isFutureMonth,
  };
}

export interface OtAttendanceInput {
  companyId: string;
  employeeId: string;
  date: Date | string;
  checkIn?: Date | string | null;
  checkOut?: Date | string | null;
  breakDuration?: number | null;
  teaBreakDuration?: number | null;
  lunchDuration?: number | null;
}

export interface OtBreakdownEntry {
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  workedHours: number;
  otHours: number;
  otStatus?: string;
  isSunday: boolean;
  isHoliday: boolean;
}

/**
 * Calculates monthly OT Days and OT Hours strictly from attendance records.
 * - Sundays & company holidays: entire worked duration (check-out - check-in - breaks) counts as OT.
 * - Mon–Sat: OT = max(0, worked minutes - shift duration minutes).
 * - Multiple check-ins on the same date are summed before subtracting shift duration.
 * - Night shifts crossing midnight (checkOut < checkIn) roll over +24h.
 * - Records missing check-out are skipped and reported in missingCheckOutDates.
 * - Only records matching companyId & employeeId are included.
 */
export function calculateMonthlyOtFromAttendance(params: {
  companyId: string;
  employeeId: string;
  records: OtAttendanceInput[];
  shiftDurationMinutes: number;
  holidayDates?: Set<string>;
}) {
  const holidaySet = params.holidayDates || new Set<string>();
  const toUtcDateKey = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

  const byDate = new Map<string, OtAttendanceInput[]>();
  const missingSet = new Set<string>();

  for (const r of params.records || []) {
    if (r.companyId !== params.companyId || r.employeeId !== params.employeeId) continue;
    const d = r.date instanceof Date ? r.date : new Date(r.date);
    if (Number.isNaN(d.getTime())) continue;
    const dateKey = toUtcDateKey(d);
    if (!r.checkIn || !r.checkOut) {
      if (r.checkIn && !r.checkOut) missingSet.add(dateKey);
      continue;
    }
    const list = byDate.get(dateKey) || [];
    list.push(r);
    byDate.set(dateKey, list);
  }

  let totalOtMinutes = 0;
  let otDays = 0;
  const breakdown: OtBreakdownEntry[] = [];

  for (const [dateKey, list] of Array.from(byDate.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const [y, m, day] = dateKey.split('-').map(Number);
    const dayOfWeek = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
    const isSunday = dayOfWeek === 0;
    const isHoliday = holidaySet.has(dateKey);

    let workedMinutes = 0;
    let firstIn: string | null = null;
    let lastOut: string | null = null;

    for (const r of list) {
      const ci = r.checkIn instanceof Date ? r.checkIn : new Date(r.checkIn as string);
      const co = r.checkOut instanceof Date ? r.checkOut : new Date(r.checkOut as string);
      if (Number.isNaN(ci.getTime()) || Number.isNaN(co.getTime())) continue;
      let diffMin = (co.getTime() - ci.getTime()) / 60000;
      if (diffMin < 0) diffMin += 1440; // Night shift crossing midnight
      const breaks =
        Number(r.breakDuration || 0) + Number(r.teaBreakDuration || 0) + Number(r.lunchDuration || 0);
      workedMinutes += Math.max(0, diffMin - breaks);
      if (!firstIn) firstIn = ci.toISOString();
      lastOut = co.toISOString();
    }

    const otMin =
      isSunday || isHoliday
        ? Math.max(0, workedMinutes)
        : Math.max(0, workedMinutes - Math.max(0, Number(params.shiftDurationMinutes || 480)));

    const dayOtStatus = list.some((r: any) => r.otStatus === 'Approved')
      ? 'Approved'
      : list.some((r: any) => r.otStatus === 'Rejected')
        ? 'Rejected'
        : 'Pending';

    if (otMin > 0 && dayOtStatus === 'Approved') {
      otDays += 1;
      totalOtMinutes += otMin;
    }

    breakdown.push({
      date: dateKey,
      checkIn: firstIn,
      checkOut: lastOut,
      workedHours: Math.round((workedMinutes / 60) * 100) / 100,
      otHours: Math.round((otMin / 60) * 100) / 100,
      otStatus: dayOtStatus,
      isSunday,
      isHoliday,
    });
  }

  return {
    otDays,
    otHours: Math.round((totalOtMinutes / 60) * 100) / 100,
    totalOtMinutes: Math.round(totalOtMinutes),
    missingCheckOutDates: Array.from(missingSet).sort(),
    breakdown,
  };
}

export function classifyLeaveType(leaveType?: string): 'PAID' | 'UNPAID' {
  const norm = (leaveType || '').trim().toUpperCase();
  if (UNPAID_LEAVE_TYPES.has(norm) || norm.includes('LOP') || norm.includes('UNPAID') || norm.includes('LOSS OF PAY')) {
    return 'UNPAID';
  }
  if (PAID_LEAVE_TYPES.has(norm)) return 'PAID';
  return 'PAID';
}

export function computeMonthlyPreview(params: {
  monthStart: Date;
  monthEnd: Date;
  joiningDate?: Date | null;
  relievingDate?: Date | null;
  masterBasic: number;
  masterHra: number;
  masterAllowances?: number;
  annualCtc?: number | null;
  attendances: Array<{ date: Date; status: string; overtime?: number | null; checkIn?: Date | string | null; checkOut?: Date | string | null }>;
  approvedLeaves: Array<{ startDate: Date; endDate: Date; durationType?: string | null; days?: number | null; leaveType?: string | null }>;
  holidayDates: Set<string>;
  paidLeaveBalance?: number | null;
  today?: Date;
  esiPeriodEligible?: boolean;
  settings?: typeof DEFAULT_PAYROLL_SETTINGS;
}) {
  const settings = params.settings || DEFAULT_PAYROLL_SETTINGS;
  const toUtcKey = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

  const now = params.today || new Date();
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

  const joinTime = params.joiningDate
    ? Date.UTC(params.joiningDate.getUTCFullYear(), params.joiningDate.getUTCMonth(), params.joiningDate.getUTCDate())
    : null;
  const relieveTime = params.relievingDate
    ? Date.UTC(params.relievingDate.getUTCFullYear(), params.relievingDate.getUTCMonth(), params.relievingDate.getUTCDate())
    : null;

  let totalDays = 0;
  let eligibleDays = 0;
  let weeklyOffDays = 0;
  let eligibleWeeklyOffDays = 0;
  const eligibleKeys: Array<{ key: string; time: number; isSunday: boolean }> = [];
  const cur = new Date(params.monthStart.getTime());
  while (cur.getTime() <= params.monthEnd.getTime()) {
    totalDays += 1;
    const isSunday = cur.getUTCDay() === 0;
    if (isSunday) {
      weeklyOffDays += 1;
      if (joinTime === null || cur.getTime() >= joinTime) {
        eligibleWeeklyOffDays += 1;
      }
    }
    if (joinTime === null || cur.getTime() >= joinTime) {
      eligibleDays += 1;
      eligibleKeys.push({ key: toUtcKey(cur), time: cur.getTime(), isSunday });
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  const preJoiningDays = Math.max(0, totalDays - eligibleDays);

  let presentDays = 0;
  let absentDays = 0;
  let halfDays = 0;
  let otHours = 0;
  const attendedKeys = new Set<string>();

  for (const a of params.attendances) {
    const dt = new Date(a.date);
    const dayStart = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
    if (dayStart < params.monthStart.getTime() || dayStart > params.monthEnd.getTime()) continue;
    if (joinTime !== null && dayStart < joinTime) continue;
    const hasCheckInOnly = Boolean((a as any).checkIn) && !(a as any).checkOut;
    if (hasCheckInOnly) {
      otHours += Number(a.overtime || 0);
      continue;
    }
    attendedKeys.add(toUtcKey(dt));
    const st = String(a.status || '').toUpperCase();
    if (st === 'PRESENT' || st === 'LATE' || st === 'WORKED_ON_HOLIDAY') presentDays += 1;
    else if (st === 'ABSENT') absentDays += 1;
    else if (st === 'HALF_DAY') halfDays += 1;
    otHours += Number(a.overtime || 0);
  }

  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  const leaveKeys = new Set<string>();

  for (const lv of params.approvedLeaves) {
    const isHalf = String(lv.durationType || '').toLowerCase().includes('half') || lv.days === 0.5;
    const isUnpaid = classifyLeaveType(lv.leaveType || '') === 'UNPAID';
    const sTime = Math.max(
      Date.UTC(new Date(lv.startDate).getUTCFullYear(), new Date(lv.startDate).getUTCMonth(), new Date(lv.startDate).getUTCDate()),
      params.monthStart.getTime(),
      joinTime ?? 0,
    );
    const eTime = Math.min(
      Date.UTC(new Date(lv.endDate).getUTCFullYear(), new Date(lv.endDate).getUTCMonth(), new Date(lv.endDate).getUTCDate()),
      params.monthEnd.getTime(),
    );
    if (eTime < sTime) continue;

    if (isHalf) {
      const d = new Date(sTime);
      const key = toUtcKey(d);
      if (d.getUTCDay() !== 0 && !params.holidayDates.has(key) && !attendedKeys.has(key)) {
        if (isUnpaid) unpaidLeaveDays += 0.5;
        else paidLeaveDays += 0.5;
        leaveKeys.add(key);
      }
    } else {
      const ld = new Date(sTime);
      while (ld.getTime() <= eTime) {
        const key = toUtcKey(ld);
        if (ld.getUTCDay() !== 0 && !params.holidayDates.has(key) && !attendedKeys.has(key)) {
          if (isUnpaid) unpaidLeaveDays += 1;
          else paidLeaveDays += 1;
          leaveKeys.add(key);
        }
        ld.setUTCDate(ld.getUTCDate() + 1);
      }
    }
  }

  let paidHolidayDays = 0;
  for (const hKey of params.holidayDates) {
    const [y, m, d] = hKey.split('-').map(Number);
    const hTime = Date.UTC(y, m - 1, d);
    if (hTime < params.monthStart.getTime() || hTime > params.monthEnd.getTime()) continue;
    if (joinTime !== null && hTime < joinTime) continue;
    const hDate = new Date(hTime);
    if (hDate.getUTCDay() !== 0 && !attendedKeys.has(hKey)) {
      paidHolidayDays += 1;
    }
  }

  let upcomingDays = 0;
  let unmarkedDays = 0;
  const unmarkedDates: string[] = [];
  for (const { key, time, isSunday } of eligibleKeys) {
    if (isSunday || attendedKeys.has(key) || params.holidayDates.has(key) || leaveKeys.has(key)) continue;
    if (time > todayStart) {
      upcomingDays += 1;
    } else {
      unmarkedDays += 1;
      unmarkedDates.push(key);
    }
  }

  // Leave within approved balance is paid; excess beyond balance becomes LOP
  if (params.paidLeaveBalance !== null && params.paidLeaveBalance !== undefined && paidLeaveDays > params.paidLeaveBalance) {
    const excess = Math.max(0, paidLeaveDays - Math.max(0, params.paidLeaveBalance));
    paidLeaveDays = Math.max(0, params.paidLeaveBalance);
    unpaidLeaveDays += excess;
  }

  const isFutureMonth = params.monthStart.getTime() > todayStart;
  const lopDays = isFutureMonth ? 0 : absentDays + halfDays * 0.5 + unpaidLeaveDays;
  const leaveTakenDays = isFutureMonth ? 0 : paidLeaveDays + lopDays;
  const workingDaysInMonth = 26;
  const payableDays = isFutureMonth ? 0 : Math.min(26, presentDays + halfDays * 0.5 + paidLeaveDays + paidHolidayDays);
  const paidDays = payableDays;
  const attendanceClosed = !isFutureMonth && upcomingDays === 0 && unmarkedDays === 0;
  const isProvisional = !attendanceClosed;
  const paidDaysBreakup = isFutureMonth
    ? `Not started (0/26; future month)`
    : `Present ${presentDays + halfDays * 0.5} + Paid Leave ${paidLeaveDays} + Holiday ${paidHolidayDays} = ${payableDays}/26`;

  const masterAllowances = Number(params.masterAllowances || 0);
  const monthlySalary = params.masterBasic + params.masterHra + masterAllowances;
  const lopAmount = 0;
  const unmarkedLopPreview = 0;
  const preJoiningReduction = 0;

  const unpaidDays = lopDays + unmarkedDays;
  const isMidMonthJoiner = preJoiningDays > 0;
  const isMidMonthLeaver = relieveTime !== null && relieveTime < params.monthEnd.getTime();
  const calcEarned = (monthlyVal: number) => {
    if (isFutureMonth || payableDays <= 0) return 0;
    if (isMidMonthJoiner || isMidMonthLeaver) return Math.round((monthlyVal / 26) * payableDays);
    return Math.max(0, Math.round(monthlyVal - (monthlyVal / 26) * unpaidDays));
  };
  const earnedSalary = calcEarned(monthlySalary);
  const basicSalary = calcEarned(params.masterBasic);
  const allowances = calcEarned(masterAllowances);
  const hra = Math.max(0, earnedSalary - basicSalary - allowances);
  const overtimePay =
    totalDays > 0 && otHours > 0
      ? Math.round((params.masterBasic / totalDays / settings.hoursPerDay) * otHours * settings.otMultiplier)
      : 0;

  const fullMonthlyWage = monthlySalary;
  const esiEligible = Boolean(params.esiPeriodEligible) || (fullMonthlyWage > 0 && fullMonthlyWage <= settings.esiCeiling);

  const earnedBeforeBonus = earnedSalary + overtimePay;
  const ptResult = computeTamilNaduPt({
    halfYearlyGross: fullMonthlyWage * 6,
    localBody: settings.ptLocalBody,
    configured: Boolean(settings.ptConfigured) && earnedBeforeBonus > 0,
  });

  const remainingMonths = computeRemainingFyMonths(params.monthStart);
  const tdsResult = computeNewRegimeTds({
    projectedAnnualGross: fullMonthlyWage * 12,
    remainingMonths,
    configured: Boolean(settings.tdsConfigured) && earnedBeforeBonus > 0,
  });

  const pfBasePreview = settings.pfCeilingEnabled !== false ? Math.min(basicSalary, settings.pfCeiling) : basicSalary;
  const estPf = Math.round(pfBasePreview * settings.pfRate);
  const estEsi = esiEligible ? Math.ceil(earnedBeforeBonus * settings.esiEmployeeRate) : 0;
  const estPt = earnedBeforeBonus > 0 ? Math.min(earnedBeforeBonus, ptResult.monthlyPt) : 0;
  const maxTdsRoom = Math.max(0, earnedBeforeBonus - estPf - estEsi - estPt);

  const totals = computeTotals(
    {
      basicSalary,
      hra,
      allowances,
      overtimePay,
      professionalTax: estPt,
      tdsDeduction: earnedBeforeBonus > 0 ? Math.min(maxTdsRoom, tdsResult.monthlyTds) : 0,
      lopDeduction: 0,
      workingDays: totalDays,
      lopDays: 0,
      esiEligible,
    } as any,
    settings,
  );

  const fullMonthlyTotals = computeTotals(
    {
      basicSalary: params.masterBasic,
      hra: params.masterHra,
      allowances: masterAllowances,
      lopDeduction: 0,
      workingDays: totalDays,
      lopDays: 0,
      esiEligible,
    } as any,
    settings,
  );

  const annualCtc = Number(params.annualCtc || 0);
  const ctcCheck = validateAnnualCtc({
    basic: params.masterBasic,
    hra: params.masterHra,
    allowances: masterAllowances,
    employerPf: fullMonthlyTotals.employerPf,
    employerEsi: fullMonthlyTotals.employerEsi,
    annualCtc,
  });

  return {
    totalDays,
    workingDays: totalDays,
    eligibleDays,
    preJoiningDays,
    preJoiningReduction,
    weeklyOffDays,
    eligibleWeeklyOffDays,
    paidHolidayDays,
    paidDaysBreakup,
    attendanceClosed,
    presentDays,
    absentDays,
    halfDays,
    paidLeaveDays,
    unpaidLeaveDays,
    leaveTakenDays,
    leaveDays: leaveTakenDays,
    payableDays,
    paidDays,
    lopDays,
    monthlySalary,
    lopAmount,
    unmarkedLopPreview,
    earnedSalary,
    upcomingDays,
    unmarkedDays,
    unmarkedDates,
    isProvisional,
    otHours,
    basicSalary,
    hra,
    allowances,
    overtimePay,
    bonus: 0,
    arrears: 0,
    grossSalary: totals.grossSalary,
    pfDeduction: totals.pfDeduction,
    esiDeduction: totals.esiDeduction,
    employerPf: totals.employerPf,
    employerEsi: totals.employerEsi,
    esiEligible,
    professionalTax: totals.professionalTax,
    tdsDeduction: totals.tdsDeduction,
    otherDeductions: 0,
    otherDeductionsTotal: totals.professionalTax + totals.tdsDeduction,
    totalDeductions: totals.totalDeductions,
    netPayable: totals.netPayable,
    ctcMismatch: ctcCheck.ctcMismatch,
    expectedAnnualCtc: ctcCheck.expectedAnnualCtc,
    ctcDifference: ctcCheck.difference,
    missingSalaryStructure: !params.masterBasic || params.masterBasic <= 0,
    missingAttendance: params.attendances.length === 0,
    ptConfigured: Boolean(settings.ptConfigured),
    tdsConfigured: Boolean(settings.tdsConfigured),
  };
}

export function computeTotals(
  dto: Partial<CreatePayrollDto> & { esiEligible?: boolean },
  settings = DEFAULT_PAYROLL_SETTINGS,
) {
  const basicSalary = Number(dto.basicSalary || 0);
  const da = Number(dto.da || 0);
  const hra = Number(dto.hra || 0);
  const allowances = Number(dto.allowances || 0);
  const otherAllowances = Number(dto.otherAllowances || 0);
  const overtimePay = Number(dto.overtimePay || 0);
  const otHours = Number(dto.otHours || 0);
  const bonus = Number(dto.bonus || 0);
  const arrears = Number(dto.arrears || 0);

  const fixedMonthlyEarnings = basicSalary + da + hra + allowances + otherAllowances;
  const grossSalary = fixedMonthlyEarnings + overtimePay + bonus + arrears;

  const workingDays = Number(dto.workingDays ?? 26);
  const lopDays = Number(dto.lopDays ?? 0);
  const paidDays = Math.max(0, workingDays - lopDays);

  // PF wage = basic + da, with configurable ceiling (Rs 15,000) on/off
  const pfWage = basicSalary + da;
  const pfBase = settings.pfCeilingEnabled !== false ? Math.min(pfWage, settings.pfCeiling) : pfWage;
  const pfDeduction =
    dto.pfDeduction !== undefined
      ? Number(dto.pfDeduction)
      : Math.round(pfBase * settings.pfRate);
  const isEsiApplicable =
    dto.esiEligible !== undefined ? Boolean(dto.esiEligible) : grossSalary <= settings.esiCeiling;
  const esiDeduction =
    dto.esiDeduction !== undefined
      ? Number(dto.esiDeduction)
      : isEsiApplicable
        ? Math.ceil(grossSalary * settings.esiEmployeeRate)
        : 0;
  const employerPf =
    dto.employerPf !== undefined
      ? Number(dto.employerPf)
      : Math.round(pfBase * settings.pfRate);
  const employerEsi =
    dto.employerEsi !== undefined
      ? Number(dto.employerEsi)
      : isEsiApplicable
        ? Math.round(grossSalary * settings.esiEmployerRate)
        : 0;

  const lopDeduction =
    dto.lopDeduction !== undefined
      ? Number(dto.lopDeduction)
      : workingDays > 0 && lopDays > 0
        ? Math.round((fixedMonthlyEarnings * lopDays) / workingDays)
        : 0;

  const professionalTax = Number(dto.professionalTax || 0);
  const labourWelfareFund = Number(dto.labourWelfareFund || 0);
  const tdsDeduction = Number(dto.tdsDeduction || 0);
  const otherDeductions = Number(dto.otherDeductions || 0);
  const totalDeductions =
    pfDeduction +
    esiDeduction +
    professionalTax +
    labourWelfareFund +
    tdsDeduction +
    lopDeduction +
    otherDeductions;

  const netPayable = grossSalary - totalDeductions;
  if (netPayable < 0) {
    throw new BadRequestException('Net pay cannot be negative');
  }

  return {
    basicSalary,
    da,
    hra,
    allowances,
    otherAllowances,
    overtimePay,
    otHours,
    bonus,
    arrears,
    grossSalary,
    pfDeduction,
    esiDeduction,
    professionalTax,
    labourWelfareFund,
    tdsDeduction,
    lopDeduction,
    otherDeductions,
    totalDeductions,
    employerPf,
    employerEsi,
    netPayable,
    workingDays,
    paidDays,
    lopDays,
  };
}

@Injectable()
export class PayrollService implements OnModuleInit {
  private readonly logger = new Logger(PayrollService.name);
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly auditLogsService?: AuditLogsService,
  ) {}

  private getJwtSecret(): string {
    return this.configService?.get<string>('jwt.secret') ?? process.env.JWT_SECRET ?? 'default-erp-secret';
  }

  private async getCompanyPayrollSettings(companyId: string) {
    const tax = await (this.prisma as any).taxSettings?.findUnique?.({
      where: { companyId },
    });
    if (!tax) {
      return { ...DEFAULT_PAYROLL_SETTINGS };
    }
    const pfRate = Number(tax.pfRate ?? 12) / 100;
    const pfCeiling = Number(tax.pfWageCeilingLegacy ?? 15000);
    const esiCeiling = Number(tax.esiThreshold ?? 21000);
    const esiEmployeeRate = Number(tax.esiRate ?? 0.75) / 100;
    // Only mark PT/TDS configured when explicit local body / regime settings exist (do not treat schema defaults as configured)
    const ptConfigured = Boolean((tax as any).ptLocalBody && Array.isArray((tax as any).ptSlabs));
    const tdsConfigured = Boolean((tax as any).taxRegime);
    return {
      ...DEFAULT_PAYROLL_SETTINGS,
      pfRate: pfRate > 0 ? pfRate : 0.12,
      pfCeiling: pfCeiling > 0 ? pfCeiling : 15000,
      pfCeilingEnabled: pfCeiling > 0,
      esiCeiling: esiCeiling > 0 ? esiCeiling : 21000,
      esiEmployeeRate: esiEmployeeRate > 0 ? esiEmployeeRate : 0.0075,
      ptConfigured,
      tdsConfigured,
    };
  }

  private getMissingFields(emp: any): string[] {
    const missing: string[] = [];
    if (emp?.basicSalary === null || emp?.basicSalary === undefined || Number(emp.basicSalary) <= 0) {
      missing.push('Basic Salary');
    }
    if (emp?.hra === null || emp?.hra === undefined) {
      missing.push('HRA');
    }
    if (emp?.annualCtc === null || emp?.annualCtc === undefined || Number(emp.annualCtc) <= 0) {
      missing.push('Annual CTC');
    }
    const bank = emp?.bankDetails;
    if (!bank || !bank.bankName || !bank.accountNumberEncrypted || !bank.ifscCode) {
      missing.push('Bank Details');
    }
    return missing;
  }

  private async logAudit(companyId: string, userId: string | null | undefined, action: string, recordId: string, details: string) {
    if (!this.auditLogsService) return;
    try {
      await this.auditLogsService.log({
        companyId,
        userId: userId ?? null,
        actorName: userId ?? 'System',
        action,
        module: 'Payroll',
        recordId,
        details,
      });
    } catch {
      // ignore audit logging failure
    }
  }

  async listByMonth(companyId: string, month?: string) {
    const settings = await this.getCompanyPayrollSettings(companyId);
    const jwtSecret = this.getJwtSecret();
    const records = await (this.prisma as any).payrollRecord.findMany({
      where: {
        companyId,
        ...(month && month !== 'all' ? { month } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    const activeEmployees = await this.prisma.employee.findMany({
      where: { companyId, isActive: true },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        designation: { select: { name: true } },
        user: { select: { role: { select: { name: true } } } },
        employmentType: true,
        joiningDate: true,
        basicSalary: true,
        hra: true,
        annualCtc: true,
        paymentMode: true,
        bankDetails: {
          select: {
            accountHolderName: true,
            bankName: true,
            accountNumberEncrypted: true,
            ifscCode: true,
            paymentMode: true,
          },
        },
        department: { select: { name: true } },
      },
    });

    const empIds = Array.from(
      new Set([...records.map((r: any) => r.employeeId), ...activeEmployees.map((e) => e.id)]),
    ) as string[];
    const missingEmpIds = empIds.filter((id) => !activeEmployees.some((e) => e.id === id));
    const inactiveWithRecords = missingEmpIds.length > 0
      ? await this.prisma.employee.findMany({
          where: { id: { in: missingEmpIds } },
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            designation: { select: { name: true } },
            employmentType: true,
            joiningDate: true,
            basicSalary: true,
            hra: true,
            annualCtc: true,
            paymentMode: true,
            bankDetails: {
              select: {
                accountHolderName: true,
                bankName: true,
                accountNumberEncrypted: true,
                ifscCode: true,
                paymentMode: true,
              },
            },
            department: { select: { name: true } },
          },
        })
      : [];
    const employees = [...activeEmployees, ...inactiveWithRecords];
    const empMap = new Map(employees.map((e) => [e.id, e]));

    const parseMonthBounds = (m: string): { start: Date; end: Date } | null => {
      const parsed = new Date(`${m} 1`);
      if (Number.isNaN(parsed.getTime())) return null;
      const y = parsed.getFullYear();
      const mo = parsed.getMonth();
      return {
        start: new Date(Date.UTC(y, mo, 1, 0, 0, 0, 0)),
        end: new Date(Date.UTC(y, mo + 1, 0, 23, 59, 59, 999)),
      };
    };

    const monthBoundsMap = new Map<string, { start: Date; end: Date }>();
    for (const r of records as any[]) {
      if (r.month && !monthBoundsMap.has(r.month)) {
        const b = parseMonthBounds(r.month);
        if (b) monthBoundsMap.set(r.month, b);
      }
    }

    const activeBounds = month && month !== 'all' ? parseMonthBounds(month) : null;
    if (month && month !== 'all' && activeBounds && !monthBoundsMap.has(month)) {
      monthBoundsMap.set(month, activeBounds);
    }

    const allBounds = Array.from(monthBoundsMap.values());
    const minStart = allBounds.length ? new Date(Math.min(...allBounds.map((b) => b.start.getTime()))) : null;
    const maxEnd = allBounds.length ? new Date(Math.max(...allBounds.map((b) => b.end.getTime()))) : null;

    const [attendances, approvedLeaves, holidays] =
      empIds.length > 0 && minStart && maxEnd
        ? await Promise.all([
            this.prisma.attendance.findMany({
              where: {
                companyId,
                employeeId: { in: empIds },
                date: { gte: minStart, lte: maxEnd },
              },
              select: { employeeId: true, date: true, status: true, overtime: true, checkIn: true, checkOut: true },
            }),
            this.prisma.leaveRequest.findMany({
              where: {
                companyId,
                employeeId: { in: empIds },
                status: 'APPROVED',
                startDate: { lte: maxEnd },
                endDate: { gte: minStart },
              },
              select: { employeeId: true, startDate: true, endDate: true, durationType: true, days: true, leaveType: true },
            }),
            this.prisma.companyHoliday.findMany({
              where: {
                companyId,
                status: 'PUBLISHED',
                date: { lte: maxEnd },
              },
              select: { date: true, endDate: true },
            }),
          ])
        : [[], [], []];

    const allAdvances: any[] = (this.prisma as any).employeeAdvance?.findMany
      ? await (this.prisma as any).employeeAdvance.findMany({
          where: {
            companyId,
            employeeId: { in: empIds },
            status: { not: 'Cancelled' },
          },
          include: { payments: true },
          orderBy: { createdAt: 'desc' },
        })
      : [];
    const advanceByEmp = new Map<string, any>();
    for (const adv of allAdvances) {
      const existing = advanceByEmp.get(adv.employeeId);
      if (!existing || (existing.status !== 'Active' && adv.status === 'Active')) {
        advanceByEmp.set(adv.employeeId, adv);
      }
    }

    const holidayDates = new Set<string>();
    for (const h of holidays as any[]) {
      const s = new Date(h.date);
      const e = h.endDate ? new Date(h.endDate) : s;
      const cur = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
      const endMs = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
      while (cur.getTime() <= endMs) {
        holidayDates.add(
          `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(cur.getUTCDate()).padStart(2, '0')}`,
        );
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }

    const secret = jwtSecret;
    const decryptedAcctByEmpId = new Map<string, string | null>();
    for (const emp of employees) {
      decryptedAcctByEmpId.set(emp.id, decryptBankAccount(emp.bankDetails?.accountNumberEncrypted, secret));
    }

    const buildRowMeta = (emp: any) => {
      const name = emp
        ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode
        : 'Employee';
      const maskedAccountNumber = maskAccountNumber(emp?.bankDetails?.accountNumberEncrypted, secret);
      const missingFields = emp ? this.getMissingFields(emp) : ['Employee Record'];
      const isIncomplete = missingFields.length > 0;
      const others = employees
        .filter((o) => o.id !== emp?.id)
        .map((o) => ({
          employeeCode: o.employeeCode,
          name: `${o.firstName || ''} ${o.lastName || ''}`.trim() || o.employeeCode,
          accountHolderName: o.bankDetails?.accountHolderName || null,
          decryptedAccountNumber: decryptedAcctByEmpId.get(o.id) || null,
        }));
      const bankCheck = emp?.bankDetails
        ? detectBankWarnings({
            employeeName: name,
            accountHolderName: emp.bankDetails.accountHolderName,
            decryptedAccountNumber: decryptedAcctByEmpId.get(emp.id) || null,
            otherEmployees: others,
          })
        : { warnings: [], requiresHrVerification: false };
      return {
        name,
        maskedAccountNumber,
        missingFields,
        isIncomplete,
        bankWarnings: bankCheck.warnings,
      };
    };

    const mappedRecords = records.map((r: any) => {
      const emp = empMap.get(r.employeeId);
      const meta = buildRowMeta(emp);
      const bounds = r.month ? monthBoundsMap.get(r.month) : undefined;
      const masterBasicSalary = emp?.basicSalary !== null && emp?.basicSalary !== undefined ? Number(emp.basicSalary) : null;
      const masterHra = emp?.hra !== null && emp?.hra !== undefined ? Number(emp.hra) : null;
      const annualCtc = emp?.annualCtc !== null && emp?.annualCtc !== undefined ? Number(emp.annualCtc) : null;

      const preview = bounds
        ? computeMonthlyPreview({
            monthStart: bounds.start,
            monthEnd: bounds.end,
            joiningDate: emp?.joiningDate,
            relievingDate: (emp as any)?.relievingDate,
            masterBasic: masterBasicSalary || 0,
            masterHra: masterHra || 0,
            annualCtc,
            attendances: attendances.filter((a) => a.employeeId === r.employeeId),
            approvedLeaves: approvedLeaves.filter((lv) => lv.employeeId === r.employeeId),
            holidayDates,
            settings,
          })
        : null;

      const isDraftRow = r.status === 'Draft' || r.status === 'Not started';
      const manualMeta = parseManualOverride(r.reason);
      const draftEarned = isDraftRow && preview && manualMeta?.earnedSalary === undefined ? preview.earnedSalary : Number(r.basicSalary ?? 0);
      const draftPf = isDraftRow && preview && manualMeta?.pfDeduction === undefined ? preview.pfDeduction : Number(r.pfDeduction ?? 0);
      const draftEsi = isDraftRow && preview && manualMeta?.esiDeduction === undefined ? preview.esiDeduction : Number(r.esiDeduction ?? 0);
      const draftLopInput = isDraftRow && preview && manualMeta?.lopAmount === undefined ? preview.lopAmount : Number(r.lopDeduction ?? 0);

      const canonicalDraft = isDraftRow && preview
        ? calculatePayrollCanonical({
            earnedSalary: draftEarned,
            monthlySalary: (masterBasicSalary || 0) + (masterHra || 0),
            totalDays: preview.workingDays,
            lopDays: preview.lopDays,
            lopDeduction: draftLopInput,
            bonus: Number(r.bonus || 0),
            overtimePay: Number(r.overtimePay || 0),
            pfDeduction: draftPf,
            esiDeduction: draftEsi,
            otherDeductions: Number(r.otherDeductions || 0),
            otherExpenses: Number(r.otherExpenses || 0),
            advanceAmount: Number((r as any).advanceAmount || 0),
            advanceTotalPaid: Number((r as any).advanceTotalPaid || 0),
            advanceMonthlyDeduction: Number((r as any).advanceMonthlyDeduction || 0),
            advanceStartDate: (r as any).advanceStartDate || null,
            advanceThisMonthDeduction: (r as any).advanceThisMonthDeduction ?? null,
            month: r.month,
          })
        : null;

      return {
        ...r,
        ...(isDraftRow && preview && canonicalDraft
          ? {
              paidDays: preview.paidDays,
              payableDays: preview.paidDays,
              workingDays: preview.workingDays,
              basicSalary: canonicalDraft.earnedSalary,
              earnedSalary: canonicalDraft.earnedSalary,
              pfDeduction: canonicalDraft.pfDeduction,
              esiDeduction: canonicalDraft.esiDeduction,
              lopDeduction: canonicalDraft.lopDeduction,
              advanceDeduction: canonicalDraft.advanceDeduction,
              advanceBalanceAfter: canonicalDraft.advanceBalanceAfter,
              advanceStatus: canonicalDraft.advanceStatus,
              grossSalary: canonicalDraft.grossSalary,
              totalDeductions: canonicalDraft.totalDeductions,
              netPayable: canonicalDraft.netPayable,
            }
          : {}),
        empId: emp?.employeeCode || r.employeeId,
        name: meta.name,
        designation: emp?.designation?.name || null,
        roleName: (emp as any)?.user?.role?.name || null,
        employmentType: emp?.employmentType || null,
        joiningDate: emp?.joiningDate || null,
        department: emp?.department?.name || '--',
        accountHolderName: emp?.bankDetails?.accountHolderName || null,
        bankName: emp?.bankDetails?.bankName || null,
        maskedAccountNumber: meta.maskedAccountNumber,
        ifscCode: emp?.bankDetails?.ifscCode || null,
        paymentMode: emp?.paymentMode || emp?.bankDetails?.paymentMode || null,
        masterBasicSalary,
        masterHra,
        annualCtc,
        totalDays: preview ? preview.totalDays : r.workingDays,
        payableDays: preview ? preview.payableDays : r.paidDays,
        preJoiningDays: preview ? preview.preJoiningDays : 0,
        preJoiningReduction: preview ? preview.preJoiningReduction : 0,
        monthlySalary: (masterBasicSalary || 0) + (masterHra || 0) + Number(r.allowances || 0),
        lopAmount: (() => {
          if (canonicalDraft) return canonicalDraft.lopDeduction;
          const mo = parseManualOverride(r.reason);
          if (mo?.lopAmount) return mo.lopAmount.edited;
          return preview ? preview.lopAmount : Number(r.lopDeduction || 0);
        })(),
        earnedSalary: (() => {
          if (canonicalDraft) return canonicalDraft.earnedSalary;
          const mo = parseManualOverride(r.reason);
          if (mo?.earnedSalary) return mo.earnedSalary.edited;
          return Number(r.basicSalary || 0) + Number(r.hra || 0) + Number(r.allowances || 0);
        })(),
        manualOverride: parseManualOverride(r.reason),
        isManuallyEdited: Boolean(parseManualOverride(r.reason)),
        otherDeductionsTotal: Number(r.professionalTax || 0) + Number(r.tdsDeduction || 0) + Number(r.otherDeductions || 0),
        otherExpenses: Number(r.otherExpenses || 0),
        expenseNote: r.expenseNote || null,
        payDate: r.payDate ? new Date(r.payDate).toISOString().slice(0, 10) : null,
        advanceDeduction: canonicalDraft ? canonicalDraft.advanceDeduction : Number(r.advanceDeduction || 0),
        ...(() => {
          const adv = advanceByEmp.get(r.employeeId);
          if (!adv) {
            return {
              advanceAmount: 0,
              advanceMonthlyDeduction: 0,
              advanceTotalPaid: 0,
              advanceBalance: 0,
              advanceStatus: 'None',
            };
          }
          const totalPaid = (adv.payments || []).reduce((s: number, p: any) => s + Number(p.amountDeducted || 0), 0);
          const amt = Number(adv.amount || 0);
          const bal = Math.max(0, amt - totalPaid);
          return {
            advanceAmount: amt,
            advanceMonthlyDeduction: Number(adv.monthlyDeduction || 0),
            advanceTotalPaid: totalPaid,
            advanceBalance: bal,
            advanceStatus: amt <= 0 ? 'None' : bal === 0 ? 'Completed' : adv.status || 'Active',
          };
        })(),
        presentDays: preview ? preview.presentDays : 0,
        absentDays: preview ? preview.absentDays : 0,
        halfDays: preview ? preview.halfDays : 0,
        paidLeaveDays: preview ? preview.paidLeaveDays : 0,
        unpaidLeaveDays: preview ? preview.unpaidLeaveDays : 0,
        leaveTakenDays: preview ? preview.leaveTakenDays : 0,
        leaveDays: preview ? preview.leaveDays : 0,
        eligibleDays: preview ? preview.eligibleDays : r.workingDays,
        weeklyOffDays: preview ? preview.weeklyOffDays : 0,
        paidHolidayDays: preview ? preview.paidHolidayDays : 0,
        paidDaysBreakup: preview ? preview.paidDaysBreakup : null,
        attendanceClosed: preview ? preview.attendanceClosed : true,
        unmarkedDays: preview ? preview.unmarkedDays : 0,
        unmarkedDates: preview ? preview.unmarkedDates : [],
        unmarkedLopPreview: preview ? preview.unmarkedLopPreview : 0,
        upcomingDays: preview ? preview.upcomingDays : 0,
        isProvisional: preview ? preview.isProvisional : false,
        ctcMismatch: preview ? preview.ctcMismatch : false,
        expectedAnnualCtc: preview ? preview.expectedAnnualCtc : null,
        ctcDifference: preview ? preview.ctcDifference : null,
        missingFields: meta.missingFields,
        isIncomplete: meta.isIncomplete,
        bankWarnings: meta.bankWarnings,
        ptConfigured: settings.ptConfigured,
        tdsConfigured: settings.tdsConfigured,
      };
    });

    const recordEmpIds = new Set(records.map((r: any) => r.employeeId));
    const missingActive = activeEmployees
      .filter((emp) => !recordEmpIds.has(emp.id))
      .map((emp) => {
        const meta = buildRowMeta(emp);
        const masterBasicSalary = emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : null;
        const masterHra = emp.hra !== null && emp.hra !== undefined ? Number(emp.hra) : null;
        const annualCtc = emp.annualCtc !== null && emp.annualCtc !== undefined ? Number(emp.annualCtc) : null;

        const preview = activeBounds
          ? computeMonthlyPreview({
              monthStart: activeBounds.start,
              monthEnd: activeBounds.end,
              joiningDate: emp.joiningDate,
          relievingDate: (emp as any).relievingDate,
              masterBasic: masterBasicSalary || 0,
              masterHra: masterHra || 0,
              annualCtc,
              attendances: attendances.filter((a) => a.employeeId === emp.id),
              approvedLeaves: approvedLeaves.filter((lv) => lv.employeeId === emp.id),
              holidayDates,
              settings,
            })
          : null;

        return {
          id: `unprocessed-${emp.id}`,
          employeeId: emp.id,
          empId: emp.employeeCode,
          name: meta.name,
          designation: emp.designation?.name || null,
          roleName: (emp as any)?.user?.role?.name || null,
          employmentType: emp.employmentType || null,
          joiningDate: emp.joiningDate || null,
          department: emp.department?.name || '--',
          accountHolderName: emp.bankDetails?.accountHolderName || null,
          bankName: emp.bankDetails?.bankName || null,
          maskedAccountNumber: meta.maskedAccountNumber,
          ifscCode: emp.bankDetails?.ifscCode || null,
          paymentMode: emp.paymentMode || emp.bankDetails?.paymentMode || null,
          masterBasicSalary,
          masterHra,
          annualCtc,
          month: month && month !== 'all' ? month : null,
          status: meta.isIncomplete
            ? 'Incomplete'
            : preview && !preview.attendanceClosed
              ? 'Draft'
              : 'Not Processed',
          missingFields: meta.missingFields,
          isIncomplete: meta.isIncomplete,
          bankWarnings: meta.bankWarnings,
          ...(() => {
            const adv = advanceByEmp.get(emp.id);
            if (!adv) {
              return {
                advanceAmount: 0,
                advanceMonthlyDeduction: 0,
                advanceTotalPaid: 0,
                advanceBalance: 0,
                advanceStatus: 'None',
                advanceDeduction: 0,
              };
            }
            const totalPaid = (adv.payments || []).reduce((s: number, p: any) => s + Number(p.amountDeducted || 0), 0);
            const amt = Number(adv.amount || 0);
            const bal = Math.max(0, amt - totalPaid);
            const monthly = Number(adv.monthlyDeduction || 0);
            return {
              advanceAmount: amt,
              advanceMonthlyDeduction: monthly,
              advanceTotalPaid: totalPaid,
              advanceBalance: bal,
              advanceStatus: amt <= 0 ? 'None' : bal === 0 ? 'Completed' : adv.status || 'Active',
              advanceDeduction: adv.status === 'Active' ? Math.min(monthly, bal) : 0,
            };
          })(),
          ...(preview || {
            presentDays: null,
            absentDays: null,
            halfDays: null,
            paidLeaveDays: null,
            unpaidLeaveDays: null,
            leaveDays: null,
            workingDays: null,
            eligibleDays: null,
            paidDays: null,
            lopDays: null,
            otHours: null,
          }),
        };
      });

    return [...mappedRecords, ...missingActive];
  }

  async createManual(companyId: string, dto: CreatePayrollDto, enteredBy?: string) {
    const existing = await (this.prisma as any).payrollRecord.findUnique({
      where: {
        companyId_employeeId_month: {
          companyId,
          employeeId: dto.employeeId,
          month: dto.month,
        },
      },
    });
    if (existing) {
      throw new ConflictException(
        `Payroll record already exists for this employee in ${dto.month}`,
      );
    }

    const merged = {
      ...existing,
      ...dto,
    };
    const totals = computeTotals(merged);
    const status = dto.status === 'Draft' ? 'Draft' : 'Pending Approval';

    return (this.prisma as any).payrollRecord.create({
      data: {
        companyId,
        employeeId: dto.employeeId,
        month: dto.month,
        ...totals,
        reason: dto.reason,
        enteredBy: enteredBy || null,
        status,
      },
    });
  }

  async updateRecord(companyId: string, id: string, dto: UpdatePayrollDto) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Payroll record not found');
    }
    if (existing.status === 'Disbursed') {
      throw new BadRequestException('Disbursed payroll records cannot be edited');
    }

    const merged = {
      ...existing,
      ...dto,
    };
    const totals = computeTotals(merged);
    return (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        ...totals,
        workingDays: Number(dto.workingDays ?? existing.workingDays),
        paidDays: Number(dto.paidDays ?? existing.paidDays),
        lopDays: Number(dto.lopDays ?? existing.lopDays),
        reason: dto.reason !== undefined ? dto.reason : existing.reason,
        ...(dto.status ? { status: dto.status } : {}),
      },
    });
  }

  async runMonthlyPayroll(companyId: string, month: string, employeeIds?: string[], enteredBy?: string) {
    if (Array.isArray(employeeIds) && employeeIds.length === 0) {
      throw new BadRequestException('employeeIds cannot be empty');
    }
    const settings = await this.getCompanyPayrollSettings(companyId);
    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
        ...(Array.isArray(employeeIds) ? { id: { in: employeeIds } } : {}),
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        joiningDate: true,
        basicSalary: true,
        hra: true,
        annualCtc: true,
        bankDetails: {
          select: { bankName: true, accountNumberEncrypted: true, ifscCode: true },
        },
      },
    });

    const skippedEmployees = employees
      .filter((e) => !e.basicSalary || Number(e.basicSalary) <= 0)
      .map((e) => `${e.firstName || ''} ${e.lastName || ''}`.trim() || e.employeeCode);

    const eligible = employees.filter((e) => e.basicSalary && Number(e.basicSalary) > 0);

    const existing = await (this.prisma as any).payrollRecord.findMany({
      where: { companyId, month },
      select: { employeeId: true },
    });
    const existingSet = new Set(existing.map((e: any) => e.employeeId));

    const toCreate = eligible.filter((e) => !existingSet.has(e.id));
    if (toCreate.length === 0) {
      return { createdCount: 0, skippedEmployees };
    }

    const parsed = new Date(`${month} 1`);
    const hasBounds = !Number.isNaN(parsed.getTime());
    const monthStart = hasBounds ? new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), 1, 0, 0, 0, 0)) : null;
    const monthEnd = hasBounds ? new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth() + 1, 0, 23, 59, 59, 999)) : null;
    const empIds = toCreate.map((e) => e.id);

    const [attendances, approvedLeaves, holidays] =
      hasBounds && monthStart && monthEnd && this.prisma.attendance?.findMany
        ? await Promise.all([
            this.prisma.attendance.findMany({
              where: { companyId, employeeId: { in: empIds }, date: { gte: monthStart, lte: monthEnd } },
              select: { employeeId: true, date: true, status: true, overtime: true, checkIn: true, checkOut: true },
            }),
            this.prisma.leaveRequest.findMany({
              where: { companyId, employeeId: { in: empIds }, status: 'APPROVED', startDate: { lte: monthEnd }, endDate: { gte: monthStart } },
              select: { employeeId: true, startDate: true, endDate: true, durationType: true, days: true, leaveType: true },
            }),
            this.prisma.companyHoliday.findMany({
              where: { companyId, status: 'PUBLISHED', date: { lte: monthEnd } },
              select: { date: true, endDate: true },
            }),
          ])
        : [[], [], []];

    const holidayDates = new Set<string>();
    for (const h of holidays as any[]) {
      const s = new Date(h.date);
      const e = h.endDate ? new Date(h.endDate) : s;
      const cur = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
      const endMs = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
      while (cur.getTime() <= endMs) {
        holidayDates.add(`${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(cur.getUTCDate()).padStart(2, '0')}`);
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }

    const createData = toCreate.map((emp) => {
      const masterBasic = Number(emp.basicSalary || 0);
      const masterHra = Number(emp.hra ?? Math.round(masterBasic * 0.4));
      const preview =
        monthStart && monthEnd
          ? computeMonthlyPreview({
              monthStart,
              monthEnd,
              joiningDate: emp.joiningDate,
          relievingDate: (emp as any).relievingDate,
              masterBasic,
              masterHra,
              annualCtc: emp.annualCtc ? Number(emp.annualCtc) : null,
              attendances: attendances.filter((a: any) => a.employeeId === emp.id),
              approvedLeaves: approvedLeaves.filter((lv: any) => lv.employeeId === emp.id),
              holidayDates,
              settings,
            })
          : null;

      const missing = this.getMissingFields(emp);
      const status = missing.length > 0 ? 'Incomplete' : preview && !preview.attendanceClosed ? 'Draft' : 'Pending Approval';

      if (preview) {
        return {
          companyId,
          employeeId: emp.id,
          month,
          basicSalary: preview.basicSalary,
          hra: preview.hra,
          allowances: preview.allowances,
          overtimePay: preview.overtimePay,
          otHours: preview.otHours,
          bonus: 0,
          grossSalary: preview.grossSalary,
          pfDeduction: preview.pfDeduction,
          esiDeduction: preview.esiDeduction,
          employerPf: preview.employerPf,
          employerEsi: preview.employerEsi,
          professionalTax: preview.professionalTax,
          tdsDeduction: preview.tdsDeduction,
          lopDeduction: 0,
          otherDeductions: 0,
          totalDeductions: preview.totalDeductions,
          netPayable: preview.netPayable,
          workingDays: preview.workingDays,
          paidDays: preview.paidDays,
          lopDays: preview.lopDays,
          enteredBy: enteredBy || null,
          status,
        };
      }

      const totals = computeTotals({ basicSalary: masterBasic, hra: masterHra, workingDays: 26, lopDays: 0 }, settings);
      return {
        companyId,
        employeeId: emp.id,
        month,
        basicSalary: totals.basicSalary,
        hra: totals.hra,
        allowances: 0,
        overtimePay: 0,
        bonus: 0,
        grossSalary: totals.grossSalary,
        pfDeduction: totals.pfDeduction,
        esiDeduction: totals.esiDeduction,
        employerPf: totals.employerPf,
        employerEsi: totals.employerEsi,
        tdsDeduction: 0,
        lopDeduction: 0,
        otherDeductions: 0,
        totalDeductions: totals.totalDeductions,
        netPayable: totals.netPayable,
        workingDays: 26,
        paidDays: 26,
        lopDays: 0,
        enteredBy: enteredBy || null,
        status,
      };
    });

    await (this.prisma as any).payrollRecord.createMany({ data: createData });
    await this.logAudit(companyId, enteredBy, 'PAYROLL_RUN', month, `Generated ${createData.length} payroll records for ${month}`);

    return { createdCount: toCreate.length, skippedEmployees };
  }

  async approveRecord(companyId: string, userId: string, id: string) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    if (!['Draft', 'Pending Approval'].includes(existing.status)) {
      throw new BadRequestException(`Cannot approve record in ${existing.status} status`);
    }
    const emp = await this.prisma.employee.findFirst({
      where: { id: existing.employeeId, companyId },
      include: { bankDetails: true },
    });
    if (emp) {
      const missing = this.getMissingFields(emp);
      if (missing.length > 0) {
        throw new BadRequestException(`Cannot approve incomplete payroll. Missing: ${missing.join(', ')}`);
      }
    }
    const updated = await (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        status: 'Processed',
        approvedBy: userId,
        approvedAt: new Date(),
      },
    });
    await this.logAudit(companyId, userId, 'PAYROLL_APPROVED', id, `Approved payroll for ${existing.month}`);
    return updated;
  }

  async disburseRecord(companyId: string, id: string, userId?: string) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    if (existing.status !== 'Processed') {
      throw new BadRequestException('Only Approved/Processed payroll records can be marked as Paid');
    }
    const emp = await this.prisma.employee.findFirst({
      where: { id: existing.employeeId, companyId },
      include: { bankDetails: true },
    });
    if (emp) {
      const missing = this.getMissingFields(emp);
      if (missing.length > 0) {
        throw new BadRequestException(`Cannot pay incomplete payroll. Missing: ${missing.join(', ')}`);
      }
    }
    const updated = await (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        status: 'Disbursed',
        disbursedAt: new Date(),
        paymentStatusChangedBy: userId || null,
        paymentStatusChangedAt: new Date(),
      },
    });
    await this.logAudit(companyId, userId, 'PAYROLL_PAID', id, `Marked payroll as Paid for ${existing.month}`);
    return updated;
  }

  async editPayrollRow(
    companyId: string,
    userId: string,
    isAdminOrFinance: boolean,
    employeeId: string,
    body: any,
  ) {
    const month = String(body.month || '').trim();
    const reason = String(body.reason || '').trim();
    if (!month) throw new BadRequestException('Salary month is required');
    if (!reason) throw new BadRequestException('Reason is required');

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: { bankDetails: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    if (emp.userId && emp.userId === userId) {
      throw new ForbiddenException('You cannot mark your own salary as Paid; another authorised user must do it');
    }

    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { companyId, employeeId, month },
    });
    if (existing && !['Draft', 'Pending Approval', 'Not Processed', 'Incomplete'].includes(existing.status)) {
      throw new BadRequestException('Cannot edit payroll after approval');
    }

    const settings = await this.getCompanyPayrollSettings(companyId);
    const jwtSecret = this.getJwtSecret();

    const numericFields = [
      'masterBasicSalary',
      'masterHra',
      'annualCtc',
      'allowances',
      'bonus',
      'arrears',
      'professionalTax',
      'tdsDeduction',
      'otherDeductions',
    ];
    for (const f of numericFields) {
      if (body[f] !== undefined && body[f] !== null && (Number.isNaN(Number(body[f])) || Number(body[f]) < 0)) {
        throw new BadRequestException(`${f} must be a non-negative number`);
      }
    }

    const newAcctRaw = body.accountNumber && !String(body.accountNumber).startsWith('****') ? String(body.accountNumber).trim() : null;
    const hasBankOrSalaryEdit =
      body.accountHolderName !== undefined ||
      body.paymentMode !== undefined ||
      body.bankName !== undefined ||
      Boolean(newAcctRaw) ||
      body.ifscCode !== undefined ||
      body.masterBasicSalary !== undefined ||
      body.masterHra !== undefined ||
      body.annualCtc !== undefined;

    if (hasBankOrSalaryEdit && !isAdminOrFinance) {
      throw new ForbiddenException('Only Admin or Finance can edit bank details or salary structure');
    }

    const validatedAcct = newAcctRaw ? validateAccountNumber(newAcctRaw) : null;
    const validatedIfsc = body.ifscCode !== undefined && String(body.ifscCode || '').trim()
      ? validateIfscCode(String(body.ifscCode))
      : undefined;
    const effectiveBankName = body.bankName !== undefined ? String(body.bankName || '') : emp.bankDetails?.bankName;
    const effectiveIfsc = validatedIfsc ?? emp.bankDetails?.ifscCode;
    if (effectiveBankName && effectiveIfsc) {
      validateBankNameMatchesIfsc(effectiveBankName, effectiveIfsc);
    }

    const masterBasic = body.masterBasicSalary !== undefined ? Number(body.masterBasicSalary) : Number(emp.basicSalary || 0);
    const masterHra = body.masterHra !== undefined ? Number(body.masterHra) : Number(emp.hra || 0);
    const annualCtc = body.annualCtc !== undefined ? Number(body.annualCtc) : Number(emp.annualCtc || 0);
    const otherAnnualComponents = Number(body.otherAnnualComponents || 0);

    const hasSalaryStructureEdit =
      body.masterBasicSalary !== undefined ||
      body.masterHra !== undefined ||
      body.annualCtc !== undefined;

    if (hasSalaryStructureEdit && annualCtc > 0) {
      const structAllowances = Number(body.allowances ?? existing?.allowances ?? 0);
      const fullMonthlyWage = masterBasic + masterHra + structAllowances;
      const fullMonthlyTotals = computeTotals(
        {
          basicSalary: masterBasic,
          hra: masterHra,
          allowances: structAllowances,
          workingDays: 26,
          lopDays: 0,
          esiEligible: fullMonthlyWage > 0 && fullMonthlyWage <= settings.esiCeiling,
        },
        settings,
      );
      const ctcCheck = validateAnnualCtc({
        basic: masterBasic,
        hra: masterHra,
        allowances: structAllowances,
        employerPf: fullMonthlyTotals.employerPf,
        employerEsi: fullMonthlyTotals.employerEsi,
        otherAnnualComponents,
        annualCtc,
      });
      if (ctcCheck.ctcMismatch) {
        throw new BadRequestException(
          `Annual CTC mismatch: expected ₹${ctcCheck.expectedAnnualCtc}, entered ₹${ctcCheck.enteredAnnualCtc}, difference ₹${ctcCheck.difference}`,
        );
      }
    }

    if (isAdminOrFinance && hasBankOrSalaryEdit) {
      const empFullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode;
      const effectiveHolder = body.accountHolderName !== undefined ? String(body.accountHolderName || '') : emp.bankDetails?.accountHolderName;
      const effectiveDecryptedAcct = validatedAcct ?? decryptBankAccount(emp.bankDetails?.accountNumberEncrypted, jwtSecret);
      if (this.prisma.employee?.findMany) {
        const otherEmps = await this.prisma.employee.findMany({
          where: { companyId, id: { not: emp.id } },
          select: {
            employeeCode: true,
            firstName: true,
            lastName: true,
            bankDetails: { select: { accountHolderName: true, accountNumberEncrypted: true } },
          },
        });
        const bankWarnings = detectBankWarnings({
          employeeName: empFullName,
          accountHolderName: effectiveHolder,
          decryptedAccountNumber: effectiveDecryptedAcct,
          otherEmployees: otherEmps.map((o: any) => ({
            employeeCode: o.employeeCode,
            name: `${o.firstName || ''} ${o.lastName || ''}`.trim() || o.employeeCode,
            accountHolderName: o.bankDetails?.accountHolderName || null,
            decryptedAccountNumber: decryptBankAccount(o.bankDetails?.accountNumberEncrypted, jwtSecret),
          })),
        });
        if (bankWarnings.requiresHrVerification && !body.hrVerified) {
          throw new BadRequestException(
            `HR verification required for bank details: ${bankWarnings.warnings.join('; ')}`,
          );
        }
      }

      await this.prisma.employee.update({
        where: { id: emp.id },
        data: {
          basicSalary: masterBasic,
          hra: masterHra,
          annualCtc,
          ...(body.paymentMode !== undefined ? { paymentMode: body.paymentMode || null } : {}),
        },
      });

      const encryptedAcct = validatedAcct ? encryptBankAccount(validatedAcct, jwtSecret) : null;
      if (emp.bankDetails) {
        await this.prisma.employeeBankDetails.update({
          where: { employeeId: emp.id },
          data: {
            ...(body.accountHolderName !== undefined ? { accountHolderName: String(body.accountHolderName || '') } : {}),
            ...(body.bankName !== undefined ? { bankName: String(body.bankName || '') } : {}),
            ...(validatedIfsc !== undefined ? { ifscCode: validatedIfsc } : {}),
            ...(body.paymentMode !== undefined ? { paymentMode: body.paymentMode || null } : {}),
            ...(encryptedAcct ? { accountNumberEncrypted: encryptedAcct } : {}),
          },
        });
      } else if (body.bankName || validatedIfsc || encryptedAcct) {
        await this.prisma.employeeBankDetails.create({
          data: {
            employeeId: emp.id,
            accountHolderName: String(body.accountHolderName || empFullName),
            bankName: String(body.bankName || ''),
            accountNumberEncrypted: encryptedAcct || '',
            ifscCode: validatedIfsc || '',
            paymentMode: body.paymentMode || null,
          },
        });
      }
    }

    const parsedCalMonth = new Date(`${month} 1`);
    const calendarDays = !Number.isNaN(parsedCalMonth.getTime())
      ? new Date(Date.UTC(parsedCalMonth.getUTCFullYear(), parsedCalMonth.getUTCMonth() + 1, 0)).getUTCDate()
      : 31;
    const workingDays = Number(existing?.workingDays ?? body.workingDays ?? calendarDays);
    const paidDays = Number(existing?.paidDays ?? body.paidDays ?? workingDays);
    const lopDays = Number(existing?.lopDays ?? body.lopDays ?? 0);
    const otHours = Number(existing?.otHours ?? body.otHours ?? 0);

    const allowances = Number(body.allowances ?? existing?.allowances ?? 0);
    const monthlySalaryEdit = masterBasic + masterHra + allowances;
    const earnedSalaryEdit = workingDays > 0 ? Math.round((monthlySalaryEdit * paidDays) / workingDays) : 0;
    const basicSalary = workingDays > 0 ? Math.round((masterBasic * paidDays) / workingDays) : 0;
    const earnedAllowancesEdit = workingDays > 0 ? Math.round((allowances * paidDays) / workingDays) : 0;
    const hra = Math.max(0, earnedSalaryEdit - basicSalary - earnedAllowancesEdit);
    const overtimePay =
      workingDays > 0 && otHours > 0
        ? Math.round((masterBasic / workingDays / settings.hoursPerDay) * otHours * settings.otMultiplier)
        : Number(existing?.overtimePay ?? 0);

    const bonus = Number(body.bonus ?? existing?.bonus ?? 0);
    const arrears = Number(body.arrears ?? existing?.arrears ?? 0);
    const otherDeductions = Number(body.otherDeductions ?? existing?.otherDeductions ?? 0);

    const fullMonthlyWage = masterBasic + masterHra + allowances;
    const esiEligible = fullMonthlyWage > 0 && fullMonthlyWage <= settings.esiCeiling;

    const earnedBeforeBonus = basicSalary + hra + allowances + overtimePay;
    const parsedMonth = new Date(`${month} 1`);
    const monthStartForFy = !Number.isNaN(parsedMonth.getTime())
      ? new Date(Date.UTC(parsedMonth.getFullYear(), parsedMonth.getMonth(), 1))
      : new Date();
    const ptResult = computeTamilNaduPt({
      halfYearlyGross: fullMonthlyWage * 6,
      localBody: settings.ptLocalBody,
      configured: Boolean(settings.ptConfigured) && earnedBeforeBonus > 0,
    });
    const tdsResult = computeNewRegimeTds({
      projectedAnnualGross: fullMonthlyWage * 12,
      remainingMonths: computeRemainingFyMonths(monthStartForFy),
      configured: Boolean(settings.tdsConfigured) && earnedBeforeBonus > 0,
    });

    const pfBaseEdit = settings.pfCeilingEnabled !== false ? Math.min(basicSalary, settings.pfCeiling) : basicSalary;
    const estPfEdit = Math.round(pfBaseEdit * settings.pfRate);
    const estEsiEdit = esiEligible ? Math.round((earnedBeforeBonus + bonus + arrears) * settings.esiEmployeeRate) : 0;
    const professionalTax = earnedBeforeBonus > 0 ? Math.min(earnedBeforeBonus, ptResult.monthlyPt) : 0;
    const tdsRoomEdit = Math.max(0, earnedBeforeBonus + bonus + arrears - estPfEdit - estEsiEdit - professionalTax);
    const tdsDeduction = earnedBeforeBonus > 0 ? Math.min(tdsRoomEdit, tdsResult.monthlyTds) : 0;

    const totals = computeTotals(
      {
        basicSalary,
        hra,
        allowances,
        overtimePay,
        otHours,
        bonus,
        arrears,
        professionalTax,
        tdsDeduction,
        otherDeductions,
        lopDeduction: 0,
        workingDays,
        lopDays,
        esiEligible,
      },
      settings,
    );

    const auditReason = `${reason} [Edited by ${userId} at ${new Date().toISOString()}]`;
    const missing = this.getMissingFields({
      basicSalary: masterBasic,
      hra: masterHra,
      annualCtc,
      bankDetails: emp.bankDetails || (effectiveBankName && effectiveIfsc ? { bankName: effectiveBankName, ifscCode: effectiveIfsc, accountNumberEncrypted: validatedAcct || 'ok' } : null),
    });

    if (existing) {
      const updated = await (this.prisma as any).payrollRecord.update({
        where: { id: existing.id },
        data: {
          basicSalary: totals.basicSalary,
          hra: totals.hra,
          allowances: totals.allowances,
          overtimePay: totals.overtimePay,
          bonus: totals.bonus,
          arrears: totals.arrears,
          grossSalary: totals.grossSalary,
          pfDeduction: totals.pfDeduction,
          esiDeduction: totals.esiDeduction,
          professionalTax: totals.professionalTax,
          tdsDeduction: totals.tdsDeduction,
          otherDeductions: totals.otherDeductions,
          totalDeductions: totals.totalDeductions,
          employerPf: totals.employerPf,
          employerEsi: totals.employerEsi,
          netPayable: totals.netPayable,
          enteredBy: userId,
          reason: auditReason,
          ...(missing.length > 0 ? { status: 'Incomplete' } : existing.status === 'Incomplete' ? { status: 'Pending Approval' } : {}),
        },
      });
      await this.logAudit(companyId, userId, 'PAYROLL_EDITED', existing.id, auditReason);
      return updated;
    }

    const created = await (this.prisma as any).payrollRecord.create({
      data: {
        companyId,
        employeeId: emp.id,
        month,
        basicSalary: totals.basicSalary,
        hra: totals.hra,
        allowances: totals.allowances,
        overtimePay: totals.overtimePay,
        otHours,
        bonus: totals.bonus,
        arrears: totals.arrears,
        grossSalary: totals.grossSalary,
        pfDeduction: totals.pfDeduction,
        esiDeduction: totals.esiDeduction,
        professionalTax: totals.professionalTax,
        tdsDeduction: totals.tdsDeduction,
        lopDeduction: 0,
        otherDeductions: totals.otherDeductions,
        totalDeductions: totals.totalDeductions,
        employerPf: totals.employerPf,
        employerEsi: totals.employerEsi,
        netPayable: totals.netPayable,
        workingDays,
        paidDays,
        lopDays,
        enteredBy: userId,
        reason: auditReason,
        status: missing.length > 0 ? 'Incomplete' : 'Pending Approval',
      },
    });
    await this.logAudit(companyId, userId, 'PAYROLL_CREATED', created.id, auditReason);
    return created;
  }

  async recalculateRecord(companyId: string, id: string) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    if (['Processed', 'Approved', 'Disbursed', 'Paid'].includes(existing.status)) {
      throw new BadRequestException(`Cannot recalculate payroll in ${existing.status} status (Approved/Paid records are locked)`);
    }

    const existingOverride = parseManualOverride(existing.reason);
    const settings = await this.getCompanyPayrollSettings(companyId);
    const emp = await this.prisma.employee.findFirst({
      where: { id: existing.employeeId, companyId },
      select: { basicSalary: true, hra: true, joiningDate: true, annualCtc: true },
    });

    const masterBasic = emp?.basicSalary !== null && emp?.basicSalary !== undefined ? Number(emp.basicSalary) : Number(existing.basicSalary || 0);
    const masterHra = emp?.hra !== null && emp?.hra !== undefined ? Number(emp.hra) : Number(existing.hra || 0);
    const fullMonthlyWage = masterBasic + masterHra + Number(existing.allowances || 0);
    const esiEligible = fullMonthlyWage > 0 && fullMonthlyWage <= settings.esiCeiling;

    const totals = computeTotals(
      {
        ...existing,
        basicSalary: masterBasic,
        hra: masterHra,
        bonus: existing.bonus,
        arrears: existing.arrears,
        otherDeductions: existing.otherDeductions,
        esiEligible,
      },
      settings,
    );

    if (existingOverride) {
      const lopDeduction = existingOverride.lopAmount ? existingOverride.lopAmount.edited : totals.lopDeduction;
      const earnedSalary = existingOverride.earnedSalary
        ? existingOverride.earnedSalary.edited
        : Math.max(0, fullMonthlyWage - lopDeduction);
      const basicRatio = fullMonthlyWage > 0 ? masterBasic / fullMonthlyWage : 0;
      const earnedBasic = Math.round(earnedSalary * basicRatio);
      const earnedHra = Math.max(0, earnedSalary - earnedBasic - Number(existing.allowances || 0));
      const pfBase = settings.pfCeilingEnabled !== false ? Math.min(earnedBasic, settings.pfCeiling) : earnedBasic;
      const pfDeduction = existingOverride.pfDeduction
        ? existingOverride.pfDeduction.edited
        : Math.round(pfBase * settings.pfRate);
      const grossSalary = earnedSalary + Number(existing.overtimePay || 0) + Number(existing.bonus || 0) + Number(existing.arrears || 0);
      const esiDeduction = existingOverride.esiDeduction
        ? existingOverride.esiDeduction.edited
        : esiEligible
          ? Math.ceil(grossSalary * settings.esiEmployeeRate)
          : 0;
      const otherDeductionsTotal =
        Number(existing.professionalTax || 0) +
        Number(existing.tdsDeduction || 0) +
        Number(existing.otherDeductions || 0);
      const totalDeductions = pfDeduction + esiDeduction + otherDeductionsTotal;
      const netPayable = Math.max(0, grossSalary - totalDeductions);

      return (this.prisma as any).payrollRecord.update({
        where: { id },
        data: {
          basicSalary: earnedBasic,
          hra: earnedHra,
          grossSalary,
          pfDeduction,
          esiDeduction,
          lopDeduction,
          totalDeductions,
          employerPf: totals.employerPf,
          employerEsi: totals.employerEsi,
          netPayable,
        },
      });
    }

    return (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        basicSalary: totals.basicSalary,
        hra: totals.hra,
        grossSalary: totals.grossSalary,
        pfDeduction: totals.pfDeduction,
        esiDeduction: totals.esiDeduction,
        tdsDeduction: totals.tdsDeduction,
        lopDeduction: totals.lopDeduction,
        totalDeductions: totals.totalDeductions,
        employerPf: totals.employerPf,
        employerEsi: totals.employerEsi,
        netPayable: totals.netPayable,
      },
    });
  }

  async markRowAsPaid(
    companyId: string,
    userId: string,
    employeeId: string,
    body: { month?: string; paymentDate?: string; transactionRef?: string },
  ) {
    const month = String(body.month || '').trim();
    const transactionRef = String(body.transactionRef || '').trim();
    if (!month) throw new BadRequestException('Salary month is required');

    const paymentDate = body.paymentDate ? new Date(body.paymentDate) : new Date();
    if (Number.isNaN(paymentDate.getTime())) {
      throw new BadRequestException('Invalid payment date');
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: { bankDetails: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    if (emp.userId && emp.userId === userId) {
      throw new ForbiddenException('You cannot mark your own salary as Paid; another authorised user must do it');
    }

    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { companyId, employeeId, month },
    });
    if (existing && ['Disbursed', 'Paid'].includes(existing.status)) {
      throw new ConflictException('Payroll is already marked as Paid');
    }
    if (existing && Number(existing.netPayable || 0) <= 0) {
      throw new BadRequestException('Cannot mark a zero-net-pay payroll record as Paid');
    }

    const allowTestPay =
      process.env.PAYROLL_ALLOW_TEST_PAY === 'true' && process.env.NODE_ENV !== 'production';

    // 1. Block Incomplete rows (unless test override)
    const missing = this.getMissingFields(emp);
    if (!allowTestPay && missing.length > 0) {
      throw new BadRequestException(`Cannot mark as Paid: Incomplete data. Missing: ${missing.join(', ')}`);
    }

    // 2. Validate Bank Details (account digits, IFSC, bank name match)
    const jwtSecret = this.getJwtSecret();
    const decryptedAcct = decryptBankAccount(emp.bankDetails?.accountNumberEncrypted, jwtSecret);
    if (!allowTestPay) {
      if (!decryptedAcct) {
        throw new BadRequestException('Cannot mark as Paid: Bank account number is invalid or cannot be decrypted');
      }
      validateAccountNumber(decryptedAcct);
      const validatedIfsc = validateIfscCode(emp.bankDetails?.ifscCode || '');
      validateBankNameMatchesIfsc(emp.bankDetails?.bankName, validatedIfsc);
    }

    // 3. Calculate preview & check attendance closed + CTC valid
    const settings = await this.getCompanyPayrollSettings(companyId);
    const parsed = new Date(`${month} 1`);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid salary month format');
    }
    const monthStart = new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), 1, 0, 0, 0, 0));
    const monthEnd = new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth() + 1, 0, 23, 59, 59, 999));

    const [attendances, approvedLeaves, holidays] =
      this.prisma.attendance?.findMany
        ? await Promise.all([
            this.prisma.attendance.findMany({
              where: { companyId, employeeId: emp.id, date: { gte: monthStart, lte: monthEnd } },
              select: { date: true, status: true, overtime: true },
            }),
            this.prisma.leaveRequest.findMany({
              where: { companyId, employeeId: emp.id, status: 'APPROVED', startDate: { lte: monthEnd }, endDate: { gte: monthStart } },
              select: { startDate: true, endDate: true, durationType: true, days: true, leaveType: true },
            }),
            this.prisma.companyHoliday.findMany({
              where: { companyId, status: 'PUBLISHED', date: { lte: monthEnd } },
              select: { date: true, endDate: true },
            }),
          ])
        : [[], [], []];

    const holidayDates = new Set<string>();
    for (const h of holidays as any[]) {
      const s = new Date(h.date);
      const e = h.endDate ? new Date(h.endDate) : s;
      const cur = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
      const endMs = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
      while (cur.getTime() <= endMs) {
        holidayDates.add(`${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(cur.getUTCDate()).padStart(2, '0')}`);
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }

    const preview = computeMonthlyPreview({
      monthStart,
      monthEnd,
      joiningDate: emp.joiningDate,
      masterBasic: Number(emp.basicSalary || 0),
      masterHra: Number(emp.hra || 0),
      masterAllowances: Number(existing?.allowances || 0),
      annualCtc: Number(emp.annualCtc || 0),
      attendances,
      approvedLeaves,
      holidayDates,
      settings,
    });

    if (!allowTestPay && !preview.attendanceClosed) {
      throw new BadRequestException(
        `Cannot mark as Paid: Attendance is not closed (${preview.unmarkedDays} unmarked, ${preview.upcomingDays} upcoming days)`,
      );
    }

    if (!allowTestPay && preview.ctcMismatch) {
      throw new BadRequestException(
        `Cannot mark as Paid: Annual CTC mismatch (expected ₹${preview.expectedAnnualCtc}, entered ₹${emp.annualCtc}, diff ₹${preview.ctcDifference})`,
      );
    }

    const testTag = allowTestPay ? ' [TEST_PAY]' : '';
    const refPart = transactionRef ? `ref ${transactionRef}` : 'ref pending';
    const auditNote = `Paid via ${refPart} on ${paymentDate.toISOString().slice(0, 10)} by ${userId}${testTag}`;
    const dataPayload = {
      basicSalary: preview.basicSalary,
      hra: preview.hra,
      allowances: preview.allowances,
      overtimePay: preview.overtimePay,
      otHours: preview.otHours,
      bonus: Number(existing?.bonus ?? 0),
      arrears: Number(existing?.arrears ?? 0),
      grossSalary: preview.grossSalary + Number(existing?.bonus ?? 0) + Number(existing?.arrears ?? 0),
      pfDeduction: preview.pfDeduction,
      esiDeduction: preview.esiDeduction,
      employerPf: preview.employerPf,
      employerEsi: preview.employerEsi,
      professionalTax: preview.professionalTax,
      tdsDeduction: preview.tdsDeduction,
      lopDeduction: 0,
      otherDeductions: Number(existing?.otherDeductions ?? 0),
      totalDeductions: preview.totalDeductions + Number(existing?.otherDeductions ?? 0),
      netPayable:
        preview.grossSalary +
        Number(existing?.bonus ?? 0) +
        Number(existing?.arrears ?? 0) -
        (preview.totalDeductions + Number(existing?.otherDeductions ?? 0)),
      workingDays: preview.totalDays,
      paidDays: preview.payableDays,
      lopDays: preview.lopDays,
      status: 'Disbursed',
      disbursedAt: paymentDate,
      paymentStatusChangedBy: userId,
      paymentStatusChangedAt: new Date(),
      enteredBy: existing?.enteredBy || userId,
      reason: auditNote,
    };

    const saved = existing
      ? await (this.prisma as any).payrollRecord.update({
          where: { id: existing.id },
          data: dataPayload,
        })
      : await (this.prisma as any).payrollRecord.create({
          data: {
            companyId,
            employeeId: emp.id,
            month,
            ...dataPayload,
          },
        });

    // Post AdvancePayment if employee has an active advance and it hasn't been posted for this month
    if ((this.prisma as any).employeeAdvance?.findFirst && (this.prisma as any).advancePayment?.findUnique) {
      const activeAdv = await (this.prisma as any).employeeAdvance.findFirst({
        where: { companyId, employeeId: emp.id, status: 'Active' },
        include: { payments: true },
      });
      if (activeAdv) {
        const dupPayment = await (this.prisma as any).advancePayment.findUnique({
          where: { advanceId_month: { advanceId: activeAdv.id, month } },
        });
        if (!dupPayment) {
          const alreadyPaid = (activeAdv.payments || []).reduce(
            (sum: number, p: any) => sum + Number(p.amountDeducted || 0),
            0,
          );
          const remBal = Math.max(0, Number(activeAdv.amount || 0) - alreadyPaid);
          const advDed =
            existing && Number(existing.advanceDeduction || 0) > 0
              ? Math.min(Number(existing.advanceDeduction), remBal)
              : Math.min(Number(activeAdv.monthlyDeduction || 0), remBal);
          if (advDed > 0) {
            const balanceAfter = Math.max(0, remBal - advDed);
            await (this.prisma as any).advancePayment.create({
              data: {
                advanceId: activeAdv.id,
                companyId,
                employeeId: emp.id,
                payrollRecordId: saved.id,
                month,
                amountDeducted: advDed,
                balanceAfter,
              },
            });
            await (this.prisma as any).payrollRecord.update({
              where: { id: saved.id },
              data: {
                advanceDeduction: advDed,
                totalDeductions: Number(saved.totalDeductions || 0) + advDed,
                netPayable: Math.max(0, Number(saved.netPayable || 0) - advDed),
              },
            });
            if (balanceAfter === 0) {
              await (this.prisma as any).employeeAdvance.update({
                where: { id: activeAdv.id },
                data: { status: 'Completed', completedAt: new Date() },
              });
            }
          }
        }
      }
    }

    await this.logAudit(
      companyId,
      userId,
      allowTestPay ? 'PAYROLL_TEST_PAID' : 'PAYROLL_PAID',
      saved.id,
      auditNote,
    );
    return { ...saved, isTestPaid: allowTestPay };
  }

  async revertTestPaidToDraft(companyId: string, userId: string, id: string) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    const isTestPaid = String(existing.reason || '').includes('[TEST_PAY]');
    if (!isTestPaid || !['Disbursed', 'Paid'].includes(existing.status)) {
      throw new BadRequestException('Only test-paid payroll records can be reverted to Draft');
    }
    // Discard the saved snapshot so the row recalculates live from current attendance & leave as Draft
    await (this.prisma as any).payrollRecord.delete({ where: { id } });
    await this.logAudit(
      companyId,
      userId,
      'PAYROLL_REVERTED_TO_DRAFT',
      id,
      `Discarded test-paid snapshot for ${existing.month} and reverted to live Draft by ${userId}`,
    );
    return { id, status: 'Draft', discarded: true };
  }

  async updatePaymentReference(
    companyId: string,
    userId: string,
    id: string,
    transactionRef?: string,
  ) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    if (!['Disbursed', 'Paid'].includes(existing.status)) {
      throw new BadRequestException('Payment reference can only be updated on Paid records');
    }
    const cleanRef = String(transactionRef || '').trim();
    const prevReason = String(existing.reason || '');
    const updatedReason = prevReason.includes('ref ')
      ? prevReason.replace(/ref\s+(?:pending|[^\s]+)/i, cleanRef ? `ref ${cleanRef}` : 'ref pending')
      : `${prevReason} | ref ${cleanRef || 'pending'}`.trim();

    const updated = await (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        reason: updatedReason,
        paymentStatusChangedBy: userId,
        paymentStatusChangedAt: new Date(),
      },
    });
    await this.logAudit(
      companyId,
      userId,
      'PAYROLL_REFERENCE_UPDATED',
      id,
      `Updated payment reference to "${cleanRef || 'pending'}" by ${userId}`,
    );
    return updated;
  }

  async recalculateMonth(companyId: string, month: string) {
    const rows = await (this.prisma as any).payrollRecord.findMany({
      where: {
        companyId,
        month,
        status: { notIn: ['Processed', 'Approved', 'Disbursed', 'Paid'] },
      },
      select: { id: true },
    });
    const updatedIds: string[] = [];
    for (const r of rows) {
      await this.recalculateRecord(companyId, r.id);
      updatedIds.push(r.id);
    }
    return { recalculatedCount: updatedIds.length, skippedApprovedOrPaid: true };
  }

  async overridePayrollValues(
    companyId: string,
    userId: string,
    employeeId: string,
    body: {
      month: string;
      lopAmount?: number | null;
      earnedSalary?: number | null;
      pfDeduction?: number | null;
      esiDeduction?: number | null;
      reason: string;
    },
  ) {
    const month = String(body.month || '').trim();
    const reason = String(body.reason || '').trim();
    if (!month) throw new BadRequestException('Salary month is required');
    if (!reason) throw new BadRequestException('Reason is required');

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: { bankDetails: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    if (emp.userId && emp.userId === userId) {
      throw new ForbiddenException('HR cannot edit their own salary; another authorised user must do it');
    }

    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { companyId, employeeId, month },
    });
    if (existing && ['Approved', 'Disbursed', 'Paid'].includes(existing.status)) {
      throw new BadRequestException(`Cannot edit payroll in ${existing.status} status (Approved/Paid records are read-only)`);
    }

    const settings = await this.getCompanyPayrollSettings(companyId);
    const parsedM = new Date(`${month} 1`);
    const bounds = Number.isNaN(parsedM.getTime())
      ? null
      : {
          start: new Date(Date.UTC(parsedM.getFullYear(), parsedM.getMonth(), 1)),
          end: new Date(Date.UTC(parsedM.getFullYear(), parsedM.getMonth() + 1, 0, 23, 59, 59, 999)),
        };
    const masterBasic = emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : 0;
    const masterHra = emp.hra !== null && emp.hra !== undefined ? Number(emp.hra) : 0;
    const allowances = Number(existing?.allowances ?? 0);
    const monthlySalary = masterBasic + masterHra + allowances;

    const attendances = bounds
      ? await this.prisma.attendance.findMany({
          where: { employeeId: emp.id, date: { gte: bounds.start, lte: bounds.end } },
        })
      : [];
    const approvedLeaves = bounds
      ? await this.prisma.leaveRequest.findMany({
          where: { employeeId: emp.id, status: 'APPROVED', startDate: { lte: bounds.end }, endDate: { gte: bounds.start } },
        })
      : [];
    const holidayDates = new Set<string>(
      bounds
        ? (
            await this.prisma.companyHoliday.findMany({
              where: { companyId, date: { gte: bounds.start, lte: bounds.end } },
              select: { date: true },
            })
          ).map((h: any) => new Date(h.date).toISOString().slice(0, 10))
        : [],
    );

    const preview = bounds
      ? computeMonthlyPreview({
          monthStart: bounds.start,
          monthEnd: bounds.end,
          joiningDate: emp.joiningDate,
          relievingDate: (emp as any).relievingDate,
          masterBasic,
          masterHra,
          annualCtc: emp.annualCtc !== null && emp.annualCtc !== undefined ? Number(emp.annualCtc) : null,
          attendances,
          approvedLeaves,
          holidayDates,
          settings,
        })
      : null;

    const autoLopAmount = preview ? preview.lopAmount : 0;
    const autoEarnedSalary = preview ? preview.earnedSalary : monthlySalary;
    const autoPf = preview ? preview.pfDeduction : 0;
    const autoEsi = preview ? preview.esiDeduction : 0;
    const preJoiningReduction = preview ? preview.preJoiningReduction : 0;
    const otPay = Number(existing?.overtimePay ?? preview?.overtimePay ?? 0);
    const bonus = Number(existing?.bonus ?? 0);
    const arrears = Number(existing?.arrears ?? 0);
    const otherDeductionsTotal =
      Number(existing?.professionalTax ?? preview?.professionalTax ?? 0) +
      Number(existing?.tdsDeduction ?? preview?.tdsDeduction ?? 0) +
      Number(existing?.otherDeductions ?? 0);
    const fullMonthlyWage = monthlySalary;
    const esiEligible = fullMonthlyWage > 0 && fullMonthlyWage <= settings.esiCeiling;

    const fieldsToCheck: Array<[string, number | null | undefined]> = [
      ['lopAmount', body.lopAmount],
      ['earnedSalary', body.earnedSalary],
      ['pfDeduction', body.pfDeduction],
      ['esiDeduction', body.esiDeduction],
    ];
    for (const [name, val] of fieldsToCheck) {
      if (val !== undefined && val !== null) {
        const num = Number(val);
        if (Number.isNaN(num) || num < 0) {
          throw new BadRequestException(`${name} must be a non-negative number`);
        }
      }
    }
    if (body.lopAmount !== undefined && body.lopAmount !== null && Number(body.lopAmount) > monthlySalary) {
      throw new BadRequestException('LOP Amount cannot exceed the monthly salary');
    }

    const prevOverride = parseManualOverride(existing?.reason);
    const meta: ManualOverrideMeta = {
      ...(prevOverride || {}),
      reason,
      editedBy: userId,
      editedAt: new Date().toISOString(),
    };

    const hasLopInput = body.lopAmount !== undefined && body.lopAmount !== null;
    const hasEarnedInput = body.earnedSalary !== undefined && body.earnedSalary !== null;
    const hasPfInput = body.pfDeduction !== undefined && body.pfDeduction !== null;
    const hasEsiInput = body.esiDeduction !== undefined && body.esiDeduction !== null;

    let finalLopAmount = prevOverride?.lopAmount?.edited ?? autoLopAmount;
    if (hasLopInput) {
      finalLopAmount = Math.round(Number(body.lopAmount));
      meta.lopAmount = { auto: autoLopAmount, edited: finalLopAmount };
    }

    let finalEarnedSalary =
      prevOverride?.earnedSalary?.edited ??
      (prevOverride?.lopAmount
        ? Math.max(0, Math.round(monthlySalary - finalLopAmount - preJoiningReduction))
        : autoEarnedSalary);
    if (hasEarnedInput) {
      finalEarnedSalary = Math.round(Number(body.earnedSalary));
      meta.earnedSalary = { auto: autoEarnedSalary, edited: finalEarnedSalary };
    } else if (hasLopInput) {
      finalEarnedSalary = Math.max(0, Math.round(monthlySalary - finalLopAmount - preJoiningReduction));
      delete meta.earnedSalary;
    }

    const basicRatio = monthlySalary > 0 ? masterBasic / monthlySalary : 0;
    const earnedBasic = Math.round(finalEarnedSalary * basicRatio);
    const earnedHra = Math.max(0, finalEarnedSalary - earnedBasic - allowances);
    const grossSalary = finalEarnedSalary + otPay + bonus + arrears;

    const pfBase = settings.pfCeilingEnabled !== false ? Math.min(earnedBasic, settings.pfCeiling) : earnedBasic;
    let finalPf = prevOverride?.pfDeduction?.edited ?? (hasLopInput || hasEarnedInput || prevOverride?.lopAmount || prevOverride?.earnedSalary ? Math.round(pfBase * settings.pfRate) : autoPf);
    if (hasPfInput) {
      finalPf = Math.round(Number(body.pfDeduction));
      meta.pfDeduction = { auto: autoPf, edited: finalPf };
    } else if (hasLopInput || hasEarnedInput) {
      finalPf = Math.round(pfBase * settings.pfRate);
      delete meta.pfDeduction;
    }

    let finalEsi = prevOverride?.esiDeduction?.edited ?? (hasLopInput || hasEarnedInput || prevOverride?.lopAmount || prevOverride?.earnedSalary ? (esiEligible ? Math.ceil(grossSalary * settings.esiEmployeeRate) : 0) : autoEsi);
    if (hasEsiInput) {
      finalEsi = Math.round(Number(body.esiDeduction));
      meta.esiDeduction = { auto: autoEsi, edited: finalEsi };
    } else if (hasLopInput || hasEarnedInput) {
      finalEsi = esiEligible ? Math.ceil(grossSalary * settings.esiEmployeeRate) : 0;
      delete meta.esiDeduction;
    }

    const totalDeductions = finalPf + finalEsi + otherDeductionsTotal;
    const netPayable = Math.max(0, grossSalary - totalDeductions);
    const updatedReason = attachManualOverrideTag(reason, meta);

    let saved: any;
    if (existing) {
      saved = await (this.prisma as any).payrollRecord.update({
        where: { id: existing.id },
        data: {
          basicSalary: earnedBasic,
          hra: earnedHra,
          allowances,
          overtimePay: otPay,
          bonus,
          arrears,
          grossSalary,
          pfDeduction: finalPf,
          esiDeduction: finalEsi,
          lopDeduction: finalLopAmount,
          totalDeductions,
          netPayable,
          enteredBy: userId,
          reason: updatedReason,
        },
      });
    } else {
      saved = await (this.prisma as any).payrollRecord.create({
        data: {
          companyId,
          employeeId: emp.id,
          month,
          basicSalary: earnedBasic,
          hra: earnedHra,
          allowances,
          overtimePay: otPay,
          otHours: preview?.otHours ?? 0,
          bonus,
          arrears,
          grossSalary,
          pfDeduction: finalPf,
          esiDeduction: finalEsi,
          professionalTax: preview?.professionalTax ?? 0,
          tdsDeduction: preview?.tdsDeduction ?? 0,
          lopDeduction: finalLopAmount,
          otherDeductions: 0,
          totalDeductions,
          employerPf: preview?.employerPf ?? 0,
          employerEsi: preview?.employerEsi ?? 0,
          netPayable,
          workingDays: preview?.workingDays ?? 31,
          paidDays: preview?.paidDays ?? 31,
          lopDays: preview?.lopDays ?? 0,
          enteredBy: userId,
          reason: updatedReason,
          status: 'Draft',
        },
      });
    }

    await this.logAudit(
      companyId,
      userId,
      'PAYROLL_MANUAL_OVERRIDE',
      saved.id,
      `Manual override by ${userId}: ${JSON.stringify(meta)}`,
    );
    return { ...saved, manualOverride: meta, isManuallyEdited: true, lopAmount: finalLopAmount, earnedSalary: finalEarnedSalary };
  }

  async resetPayrollOverride(
    companyId: string,
    userId: string,
    employeeId: string,
    body: { month: string },
  ) {
    const month = String(body.month || '').trim();
    if (!month) throw new BadRequestException('Salary month is required');

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    if (emp.userId && emp.userId === userId) {
      throw new ForbiddenException('HR cannot edit their own salary; another authorised user must do it');
    }

    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { companyId, employeeId, month },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    if (['Approved', 'Disbursed', 'Paid'].includes(existing.status)) {
      throw new BadRequestException(`Cannot reset payroll in ${existing.status} status`);
    }

    const stripped = stripManualOverrideTag(existing.reason);
    await (this.prisma as any).payrollRecord.update({
      where: { id: existing.id },
      data: { reason: stripped || 'Reset to auto calculation' },
    });

    const recalculated = await this.recalculateRecord(companyId, existing.id);
    await this.logAudit(
      companyId,
      userId,
      'PAYROLL_OVERRIDE_RESET',
      existing.id,
      `Manual override reset to auto by ${userId}`,
    );
    return { ...recalculated, manualOverride: null, isManuallyEdited: false };
  }

  async getPayrollRowForm(companyId: string, employeeId: string, month: string) {
    const cleanMonth = String(month || '').trim();
    if (!cleanMonth) throw new BadRequestException('Salary month is required');

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: { department: true, designation: true, bankDetails: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { companyId, employeeId, month: cleanMonth },
    });

    const monthlySalary =
      (emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : 0) +
      (emp.hra !== null && emp.hra !== undefined ? Number(emp.hra) : 0);

    const parsedM = new Date(`${cleanMonth} 1`);
    const totalDays = Number.isNaN(parsedM.getTime())
      ? 31
      : new Date(Date.UTC(parsedM.getFullYear(), parsedM.getMonth() + 1, 0)).getUTCDate();

    const activeAdv = (this.prisma as any).employeeAdvance
      ? (await (this.prisma as any).employeeAdvance.findFirst({
          where: { companyId, employeeId, status: 'Active' },
          include: { payments: true },
        })) ||
        (await (this.prisma as any).employeeAdvance.findFirst({
          where: { companyId, employeeId, status: 'Completed' },
          include: { payments: true },
          orderBy: { createdAt: 'desc' },
        }))
      : null;
    const advTotalPaid = activeAdv
      ? (activeAdv.payments || []).reduce((s: number, p: any) => s + Number(p.amountDeducted || 0), 0)
      : 0;

    const payableDays = existing ? Number(existing.paidDays ?? totalDays) : totalDays;
    const calc = calculatePayrollFormTotals({
      monthlySalary,
      payableDays,
      totalDays,
      masterBasic: emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : undefined,
      bonus: existing ? Number(existing.bonus || 0) : 0,
      otherDeductions: existing ? Number(existing.otherDeductions || 0) : 0,
      otherExpenses: existing ? Number(existing.otherExpenses || 0) : 0,
      advanceAmount: activeAdv ? Number(activeAdv.amount) : 0,
      advanceTotalPaid: advTotalPaid,
      advanceMonthlyDeduction: activeAdv ? Number(activeAdv.monthlyDeduction) : 0,
      advanceThisMonthDeduction:
        existing &&
        (Number(existing.advanceDeduction) > 0 ||
          String(existing.reason || '').includes('[ADV_SKIP]'))
          ? Number(existing.advanceDeduction)
          : undefined,
    });

    const attendancesForOt = !Number.isNaN(parsedM.getTime()) && (this.prisma as any).attendance?.findMany
      ? await (this.prisma as any).attendance.findMany({
          where: {
            employeeId,
            date: {
              gte: new Date(Date.UTC(parsedM.getFullYear(), parsedM.getMonth(), 1)),
              lte: new Date(Date.UTC(parsedM.getFullYear(), parsedM.getMonth() + 1, 0, 23, 59, 59, 999)),
            },
          },
          orderBy: { date: 'asc' },
        })
      : [];
    const otRatePerHour =
      totalDays > 0
        ? Math.round(((emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : 0) / totalDays / DEFAULT_PAYROLL_SETTINGS.hoursPerDay) * DEFAULT_PAYROLL_SETTINGS.otMultiplier)
        : 0;
    const otDetails = (attendancesForOt || [])
      .filter((a: any) => Number(a.overtime || 0) > 0)
      .map((a: any) => {
        const hrs = Number(a.overtime || 0);
        return {
          date: new Date(a.date).toISOString().slice(0, 10),
          hours: hrs,
          amount: Math.round(hrs * otRatePerHour),
        };
      });
    const otDays = otDetails.length;
    const autoOtHours = otDetails.reduce((s: number, d: any) => s + d.hours, 0);
    const autoOvertimePay = otDetails.reduce((s: number, d: any) => s + d.amount, 0);
    const otHours = existing && existing.otHours !== null && existing.otHours !== undefined ? Number(existing.otHours) : autoOtHours;
    const overtimePay = existing && existing.overtimePay !== null && existing.overtimePay !== undefined ? Number(existing.overtimePay) : autoOvertimePay;

    const isDraftOrNew = !existing || existing.status === 'Draft' || existing.status === 'Not started';
    const manualMeta = parseManualOverride(existing?.reason);
    const savedEsi =
      isDraftOrNew && manualMeta?.esiDeduction === undefined
        ? calc.esiDeduction
        : existing && existing.esiDeduction !== null && existing.esiDeduction !== undefined
          ? Number(existing.esiDeduction)
          : calc.esiDeduction;
    const savedPf =
      isDraftOrNew && manualMeta?.pfDeduction === undefined
        ? calc.pfDeduction
        : existing && existing.pfDeduction !== null && existing.pfDeduction !== undefined
          ? Number(existing.pfDeduction)
          : calc.pfDeduction;
    const savedEarned =
      isDraftOrNew && manualMeta?.earnedSalary === undefined
        ? calc.earnedSalary
        : existing && existing.basicSalary !== null && existing.basicSalary !== undefined
          ? Number(existing.basicSalary)
          : calc.earnedSalary;
    const savedBonus = existing ? Number(existing.bonus || 0) : 0;
    const savedOtherDed = existing ? Number(existing.otherDeductions || 0) : 0;
    const savedOtherExp = existing ? Number(existing.otherExpenses || 0) : 0;
    const formGross = savedEarned + savedBonus + overtimePay;
    const formTotalDed = savedPf + savedEsi + savedOtherDed + calc.thisMonthAdvanceDeduction;
    const formNet = Math.max(0, formGross - formTotalDed + savedOtherExp);

    return {
      ...calc,
      employeeId: emp.id,
      empId: emp.employeeCode,
      name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim(),
      month: cleanMonth,
      status: existing?.status || 'Draft',
      monthlySalary,
      payableDays,
      totalDays,
      otDays,
      otHours,
      otRatePerHour,
      overtimePay,
      otDetails,
      otherExpenses: savedOtherExp,
      expenseNote: existing?.expenseNote || '',
      payDate: existing?.payDate ? new Date(existing.payDate).toISOString().slice(0, 10) : null,
      lopDeduction: existing ? Number(existing.lopDeduction || 0) : 0,
      lopAmount: existing ? Number(existing.lopDeduction || 0) : 0,
      esiDeduction: savedEsi,
      pfDeduction: savedPf,
      earnedSalary: savedEarned,
      advanceDeduction: calc.thisMonthAdvanceDeduction,
      advanceAmount: activeAdv ? Number(activeAdv.amount) : 0,
      advanceStartDate: activeAdv?.startDate || null,
      advanceMonthlyDeduction: activeAdv ? Number(activeAdv.monthlyDeduction) : 0,
      advanceTotalPaid: advTotalPaid,
      advanceHistory: activeAdv?.payments || [],
      grossSalary: formGross,
      totalDeductions: formTotalDed,
      netPayable: formNet,
      manualOverride: parseManualOverride(existing?.reason),
      reason: stripManualOverrideTag(existing?.reason)
        .replace(/\[(?:REVERTED_BY_[^\]]*|TEST_PAY|ADV_SKIP)\]/g, '')
        .replace(/^(?:Auto-created monthly draft|Not started \(future month\))$/i, '')
        .replace(/Paid via ref[^\]]*$/i, '')
        .replace(/\s+/g, ' ')
        .trim(),
    };
  }

  async savePayrollRowDraft(companyId: string, userId: string, employeeId: string, body: any) {
    const month = String(body.month || '').trim();
    if (!month) throw new BadRequestException('Salary month is required');

    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId } });
    if (!emp) throw new NotFoundException('Employee not found');
    if (emp.userId && emp.userId === userId) {
      throw new ForbiddenException('HR cannot edit their own salary');
    }

    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { companyId, employeeId, month },
    });
    if (existing && ['Approved', 'Disbursed', 'Paid'].includes(existing.status)) {
      throw new BadRequestException('Cannot edit finalized payroll');
    }

    const hasManualOverride =
      body.overrides?.earnedSalary !== undefined ||
      body.overrides?.pfDeduction !== undefined ||
      body.overrides?.esiDeduction !== undefined;
    const reason = String(body.reason || '').trim();
    if (hasManualOverride && !reason) {
      throw new BadRequestException('Reason is required for manual changes');
    }

    const monthlySalary =
      body.monthlySalary !== undefined
        ? Number(body.monthlySalary)
        : (emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : 0) +
          (emp.hra !== null && emp.hra !== undefined ? Number(emp.hra) : 0);

    const activeAdv = (this.prisma as any).employeeAdvance
      ? (await (this.prisma as any).employeeAdvance.findFirst({
          where: { companyId, employeeId, status: 'Active' },
          include: { payments: true },
        })) ||
        (await (this.prisma as any).employeeAdvance.findFirst({
          where: { companyId, employeeId, status: 'Completed' },
          include: { payments: true },
          orderBy: { createdAt: 'desc' },
        }))
      : null;
    const advTotalPaid = activeAdv
      ? (activeAdv.payments || []).reduce((s: number, p: any) => s + Number(p.amountDeducted || 0), 0)
      : 0;

    const calc = calculatePayrollFormTotals({
      monthlySalary,
      payableDays: Number(body.payableDays ?? existing?.paidDays ?? 31),
      totalDays: Number(body.totalDays ?? existing?.workingDays ?? 31),
      masterBasic: emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : undefined,
      bonus: Number(body.bonus ?? existing?.bonus ?? 0),
      overtimePay: Number(body.overtimePay ?? existing?.overtimePay ?? 0),
      lopDeduction: Number(body.lopDeduction ?? body.lopAmount ?? existing?.lopDeduction ?? 0),
      otherDeductions: Number(body.otherDeductions ?? existing?.otherDeductions ?? 0),
      otherExpenses: Number(body.otherExpenses ?? existing?.otherExpenses ?? 0),
      advanceAmount: activeAdv ? Number(activeAdv.amount) : 0,
      advanceTotalPaid: advTotalPaid,
      advanceMonthlyDeduction: activeAdv ? Number(activeAdv.monthlyDeduction) : 0,
      advanceThisMonthDeduction: body.advanceThisMonthDeduction,
      overrides: body.overrides,
    });

    const cleanUserReason = String(reason || 'Draft saved')
      .replace(/\[(?:REVERTED_BY_[^\]]*|TEST_PAY|ADV_SKIP|MANUAL_OVERRIDE:[\s\S]*?)\]/g, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Draft saved';
    const rawTags = String(existing?.reason || '').match(/\[(?:REVERTED_BY_[^\]]*|TEST_PAY|MANUAL_OVERRIDE:[\s\S]*?)\]/g) || [];
    const existingTags = Array.from(new Set(rawTags));
    if (activeAdv && Number(calc.thisMonthAdvanceDeduction) === 0) {
      existingTags.push('[ADV_SKIP]');
    }
    const mergedReason = [cleanUserReason, ...existingTags].join(' ').trim();

    const draftOtHours = body.otHours !== undefined && body.otHours !== null ? Math.max(0, Number(body.otHours)) : Number(existing?.otHours ?? 0);
    const draftOvertimePay = body.overtimePay !== undefined && body.overtimePay !== null ? Math.max(0, Math.round(Number(body.overtimePay))) : Number(existing?.overtimePay ?? 0);
    const draftGross = calc.grossSalary;
    const draftNet = Math.max(0, draftGross - calc.totalDeductions + Number(body.otherExpenses ?? existing?.otherExpenses ?? 0));

    const draftLop = body.lopAmount !== undefined && body.lopAmount !== null
      ? Math.max(0, Math.round(Number(body.lopAmount)))
      : body.lopDeduction !== undefined && body.lopDeduction !== null
        ? Math.max(0, Math.round(Number(body.lopDeduction)))
        : Number(existing?.lopDeduction ?? 0);

    const draftPayDate = body.payDate ? new Date(`${String(body.payDate).slice(0, 10)}T00:00:00.000Z`) : existing?.payDate ?? null;

    const data = {
      basicSalary: calc.earnedSalary,
      hra: 0,
      bonus: Number(body.bonus ?? existing?.bonus ?? 0),
      otHours: draftOtHours,
      overtimePay: draftOvertimePay,
      lopDeduction: draftLop,
      otherDeductions: Number(body.otherDeductions ?? existing?.otherDeductions ?? 0),
      otherExpenses: Number(body.otherExpenses ?? existing?.otherExpenses ?? 0),
      expenseNote: body.expenseNote !== undefined ? String(body.expenseNote || '').trim() || null : existing?.expenseNote || null,
      advanceDeduction: calc.thisMonthAdvanceDeduction,
      grossSalary: draftGross,
      pfDeduction: calc.pfDeduction,
      esiDeduction: calc.esiDeduction,
      totalDeductions: calc.totalDeductions,
      netPayable: draftNet,
      paidDays: Number(body.payableDays ?? existing?.paidDays ?? 31),
      workingDays: Number(body.totalDays ?? existing?.workingDays ?? 31),
      payDate: draftPayDate,
      enteredBy: userId,
      reason: mergedReason,
      status: existing?.status || 'Draft',
    };

    const saved = existing
      ? await (this.prisma as any).payrollRecord.update({ where: { id: existing.id }, data })
      : await (this.prisma as any).payrollRecord.create({
          data: { companyId, employeeId, month, ...data },
        });

    await this.logAudit(companyId, userId, 'PAYROLL_DRAFT_SAVED', saved.id, `Draft saved by ${userId}`);
    return {
      ...calc,
      ...saved,
      grossSalary: draftGross,
      netPayable: draftNet,
      otHours: draftOtHours,
      overtimePay: draftOvertimePay,
    };
  }

  async finalizePayrollRow(companyId: string, userId: string, employeeId: string, body: any) {
    const month = String(body.month || '').trim();
    if (!month) throw new BadRequestException('Salary month is required');

    const parsedFutureCheck = new Date(`${month} 1`);
    if (!Number.isNaN(parsedFutureCheck.getTime())) {
      const now = new Date();
      const thisMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const targetStart = new Date(Date.UTC(parsedFutureCheck.getFullYear(), parsedFutureCheck.getMonth(), 1));
      if (targetStart.getTime() > thisMonthStart.getTime()) {
        throw new BadRequestException(`Cannot finalize a future month (${month})`);
      }
    }

    return this.prisma.$transaction(async (tx: any) => {
      const emp = await tx.employee.findFirst({ where: { id: employeeId, companyId } });
      if (!emp) throw new NotFoundException('Employee not found');
      if (emp.userId && emp.userId === userId) {
        throw new ForbiddenException('HR cannot finalize their own salary');
      }

      const existing = await tx.payrollRecord.findFirst({
        where: { companyId, employeeId, month },
      });
      if (existing && ['Disbursed', 'Paid'].includes(existing.status)) {
        throw new ConflictException('Payroll is already finalized for this employee and month');
      }

      const monthlySalary =
        body.monthlySalary !== undefined
          ? Number(body.monthlySalary)
          : (emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : 0) +
            (emp.hra !== null && emp.hra !== undefined ? Number(emp.hra) : 0);

      const calc = calculatePayrollFormTotals({
        monthlySalary,
        payableDays: Number(body.payableDays ?? existing?.paidDays ?? 31),
        totalDays: Number(body.totalDays ?? existing?.workingDays ?? 31),
        masterBasic: emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : undefined,
        bonus: Number(body.bonus ?? existing?.bonus ?? 0),
        otherDeductions: Number(body.otherDeductions ?? existing?.otherDeductions ?? 0),
        otherExpenses: Number(body.otherExpenses ?? 0),
        advanceAmount: Number(body.advanceAmount ?? 0),
        advanceTotalPaid: Number(body.advanceTotalPaid ?? 0),
        advanceMonthlyDeduction: Number(body.advanceMonthlyDeduction ?? 0),
        advanceThisMonthDeduction: body.advanceThisMonthDeduction,
        overrides: body.overrides,
      });

      const data = {
        basicSalary: calc.earnedSalary,
        hra: 0,
        bonus: Number(body.bonus ?? existing?.bonus ?? 0),
        otherDeductions: Number(body.otherDeductions ?? existing?.otherDeductions ?? 0),
        otherExpenses: Number(body.otherExpenses ?? existing?.otherExpenses ?? 0),
        expenseNote: body.expenseNote !== undefined ? String(body.expenseNote || '').trim() || null : existing?.expenseNote || null,
        advanceDeduction: calc.thisMonthAdvanceDeduction,
        grossSalary: calc.grossSalary,
        pfDeduction: calc.pfDeduction,
        esiDeduction: calc.esiDeduction,
        totalDeductions: calc.totalDeductions,
        netPayable: calc.netPayable,
        paidDays: Number(body.payableDays ?? existing?.paidDays ?? 31),
        workingDays: Number(body.totalDays ?? existing?.workingDays ?? 31),
        enteredBy: userId,
        status: 'Paid',
        disbursedAt: new Date(),
        paymentStatusChangedBy: userId,
        paymentStatusChangedAt: new Date(),
      };

      const saved = existing
        ? await tx.payrollRecord.update({ where: { id: existing.id }, data })
        : await tx.payrollRecord.create({ data: { companyId, employeeId, month, ...data } });

      // Post AdvancePayment inside the same transaction and block double deduction / out-of-order finalize
      if (calc.thisMonthAdvanceDeduction > 0 && tx.employeeAdvance && tx.advancePayment) {
        const activeAdv = await tx.employeeAdvance.findFirst({
          where: { companyId, employeeId, status: 'Active' },
          include: { payments: true },
        });
        if (activeAdv) {
          const curMonthDate = new Date(`${month} 1`);
          if (!Number.isNaN(curMonthDate.getTime()) && tx.payrollRecord?.findMany) {
            const draftRows = await tx.payrollRecord.findMany({
              where: {
                companyId,
                employeeId,
                status: { notIn: ['Disbursed', 'Paid'] },
                month: { not: month },
              },
              select: { month: true },
            });
            const hasOlderDraft = (draftRows || []).some((dr: any) => {
              const d = new Date(`${dr.month} 1`);
              return !Number.isNaN(d.getTime()) && d.getTime() < curMonthDate.getTime();
            });
            if (hasOlderDraft) {
              throw new BadRequestException('Cannot finalize this month before finalizing the previous month payroll with an active advance');
            }
          }
          const dupPayment = await tx.advancePayment.findUnique({
            where: { advanceId_month: { advanceId: activeAdv.id, month } },
          });
          if (dupPayment) {
            throw new ConflictException(`Advance deduction already posted for ${month}`);
          }
          const alreadyPaid = (activeAdv.payments || []).reduce(
            (sum: number, p: any) => sum + Number(p.amountDeducted || 0),
            0,
          );
          const balanceAfter = Math.max(0, Number(activeAdv.amount) - alreadyPaid - calc.thisMonthAdvanceDeduction);
          await tx.advancePayment.create({
            data: {
              advanceId: activeAdv.id,
              companyId,
              employeeId,
              payrollRecordId: saved.id,
              month,
              amountDeducted: calc.thisMonthAdvanceDeduction,
              balanceAfter,
            },
          });
          if (balanceAfter === 0) {
            await tx.employeeAdvance.update({
              where: { id: activeAdv.id },
              data: { status: 'Completed', completedAt: new Date() },
            });
          }
        }
      }

      await this.logAudit(companyId, userId, 'PAYROLL_FINALIZED', saved.id, `Finalized by ${userId}`);
      return { ...saved, ...calc };
    });
  }

  async createEmployeeAdvance(
    companyId: string,
    userId: string,
    body: {
      employeeId: string;
      advanceRequestId?: string;
      amount: number;
      startDate: string;
      monthlyDeduction: number;
    },
  ) {
    const amount = Number(body.amount);
    const monthlyDeduction = Number(body.monthlyDeduction);
    if (!amount || amount <= 0) throw new BadRequestException('Advance amount must be > 0');
    if (!monthlyDeduction || monthlyDeduction <= 0) throw new BadRequestException('Monthly deduction must be > 0');
    if (monthlyDeduction > amount) throw new BadRequestException('Monthly deduction cannot exceed advance amount');

    const emp = await this.prisma.employee.findFirst({ where: { id: body.employeeId, companyId } });
    if (!emp) throw new NotFoundException('Employee not found');

    const existingActive = await (this.prisma as any).employeeAdvance.findFirst({
      where: { companyId, employeeId: body.employeeId, status: 'Active' },
    });
    if (existingActive) {
      throw new ConflictException('Employee already has an active advance');
    }

    if (body.advanceRequestId) {
      const req = await (this.prisma as any).advanceRequest.findFirst({
        where: { id: body.advanceRequestId, companyId, employeeId: body.employeeId },
      });
      if (!req) throw new NotFoundException('Advance request not found');
      if (String(req.status).toUpperCase() !== 'APPROVED') {
        throw new BadRequestException('Only an APPROVED advance request can create an advance');
      }
      const existingLinked = await (this.prisma as any).employeeAdvance.findUnique({
        where: { advanceRequestId: body.advanceRequestId },
      });
      if (existingLinked) {
        throw new ConflictException('An advance has already been created for this request');
      }
    }

    const created = await (this.prisma as any).employeeAdvance.create({
      data: {
        companyId,
        employeeId: body.employeeId,
        advanceRequestId: body.advanceRequestId || null,
        amount,
        startDate: new Date(body.startDate),
        monthlyDeduction,
        status: 'Active',
      },
    });
    await this.logAudit(companyId, userId, 'EMPLOYEE_ADVANCE_CREATED', created.id, `Advance of ₹${amount} created by ${userId}`);
    return created;
  }

  async recalculateDraftsForCompany(companyId: string, month: string) {
    const rows = await this.listByMonth(companyId, month);
    const draftRows = rows.filter((r: any) => r.id && (r.status === 'Draft' || r.status === 'Not started'));
    let updatedCount = 0;
    for (const r of draftRows) {
      await (this.prisma as any).payrollRecord.update({
        where: { id: r.id },
        data: {
          paidDays: r.paidDays,
          workingDays: r.workingDays,
          basicSalary: r.earnedSalary,
          pfDeduction: r.pfDeduction,
          esiDeduction: r.esiDeduction,
          lopDeduction: r.lopDeduction,
          advanceDeduction: r.advanceDeduction,
          grossSalary: r.grossSalary,
          totalDeductions: r.totalDeductions,
          netPayable: r.netPayable,
        },
      });
      updatedCount += 1;
    }
    return { success: true, month, updatedCount };
  }

  async ensureMonthlyDraftsForCompany(companyId: string, monthLabel: string) {
    const cleanMonth = String(monthLabel || '').trim();
    if (!cleanMonth) throw new BadRequestException('Month is required');

    const activeEmployees = await this.prisma.employee.findMany({
      where: { companyId, isActive: true },
      select: { id: true, basicSalary: true, hra: true, joiningDate: true, annualCtc: true },
    });

    let createdCount = 0;
    let skippedCount = 0;

    for (const emp of activeEmployees) {
      const existing = await (this.prisma as any).payrollRecord.findFirst({
        where: { companyId, employeeId: emp.id, month: cleanMonth },
        select: { id: true },
      });
      if (existing) {
        skippedCount += 1;
        continue;
      }

      const activeAdv = (this.prisma as any).employeeAdvance?.findFirst
        ? await (this.prisma as any).employeeAdvance.findFirst({
            where: { companyId, employeeId: emp.id, status: 'Active' },
            include: { payments: true },
          })
        : null;
      const alreadyPaid = activeAdv
        ? (activeAdv.payments || []).reduce((s: number, p: any) => s + Number(p.amountDeducted || 0), 0)
        : 0;
      const balance = activeAdv ? Math.max(0, Number(activeAdv.amount || 0) - alreadyPaid) : 0;
      const carriedAdvance = activeAdv ? Math.min(Number(activeAdv.monthlyDeduction || 0), balance) : 0;

      const parsedTarget = new Date(`${cleanMonth} 1`);
      const nowUtc = new Date();
      const isFutureMonth =
        !Number.isNaN(parsedTarget.getTime()) &&
        Date.UTC(parsedTarget.getFullYear(), parsedTarget.getMonth(), 1) >
          Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), 1);
      const totalDays = !Number.isNaN(parsedTarget.getTime())
        ? new Date(Date.UTC(parsedTarget.getFullYear(), parsedTarget.getMonth() + 1, 0)).getUTCDate()
        : 31;
      const monthStart = new Date(Date.UTC(parsedTarget.getFullYear(), parsedTarget.getMonth(), 1, 0, 0, 0, 0));
      const monthEnd = new Date(Date.UTC(parsedTarget.getFullYear(), parsedTarget.getMonth() + 1, 0, 23, 59, 59, 999));
      const [empAttendances, empLeaves, compHolidays, companySettings] = await Promise.all([
        this.prisma.attendance?.findMany?.({
          where: { companyId, employeeId: emp.id, date: { gte: monthStart, lte: monthEnd } },
          select: { date: true, status: true, overtime: true, checkIn: true, checkOut: true },
        }) ?? Promise.resolve([]),
        this.prisma.leaveRequest?.findMany?.({
          where: { companyId, employeeId: emp.id, status: 'APPROVED', startDate: { lte: monthEnd }, endDate: { gte: monthStart } },
          select: { startDate: true, endDate: true, durationType: true, days: true, leaveType: true },
        }) ?? Promise.resolve([]),
        this.prisma.companyHoliday?.findMany?.({
          where: { companyId, status: 'PUBLISHED', date: { gte: monthStart, lte: monthEnd } },
          select: { date: true },
        }) ?? Promise.resolve([]),
        this.getCompanyPayrollSettings(companyId),
      ]);
      const holidayDates = new Set(compHolidays.map((h: any) => new Date(h.date).toISOString().slice(0, 10)));
      const masterBasic = emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : 0;
      const masterHra = emp.hra !== null && emp.hra !== undefined ? Number(emp.hra) : 0;
      const preview = isFutureMonth
        ? null
        : computeMonthlyPreview({
            monthStart,
            monthEnd,
            joiningDate: emp.joiningDate,
          relievingDate: (emp as any).relievingDate,
            masterBasic,
            masterHra,
            annualCtc: emp.annualCtc !== null && emp.annualCtc !== undefined ? Number(emp.annualCtc) : null,
            attendances: empAttendances,
            approvedLeaves: empLeaves,
            holidayDates,
            settings: companySettings,
          });
      const payableDays = preview ? preview.paidDays : 0;
      const monthlySalary = masterBasic + masterHra;
      const calc = calculatePayrollCanonical({
        earnedSalary: preview ? preview.earnedSalary : 0,
        monthlySalary,
        totalDays: preview ? preview.workingDays : totalDays,
        lopDays: preview ? preview.lopDays : 0,
        lopDeduction: preview ? preview.lopAmount : 0,
        bonus: 0,
        overtimePay: 0,
        pfDeduction: preview ? preview.pfDeduction : 0,
        esiDeduction: preview ? preview.esiDeduction : 0,
        otherDeductions: 0,
        otherExpenses: 0,
        advanceAmount: activeAdv ? Number(activeAdv.amount || 0) : 0,
        advanceTotalPaid: alreadyPaid,
        advanceMonthlyDeduction: activeAdv ? Number(activeAdv.monthlyDeduction || 0) : 0,
        advanceStartDate: activeAdv ? activeAdv.startDate : null,
        advanceThisMonthDeduction: isFutureMonth ? 0 : undefined,
        month: cleanMonth,
      });

      await (this.prisma as any).payrollRecord.create({
        data: {
          companyId,
          employeeId: emp.id,
          month: cleanMonth,
          basicSalary: calc.earnedSalary,
          hra: 0,
          bonus: 0,
          otHours: 0,
          overtimePay: 0,
          otherDeductions: 0,
          otherExpenses: 0,
          expenseNote: null,
          advanceDeduction: isFutureMonth ? 0 : calc.advanceDeduction,
          grossSalary: calc.grossSalary,
          pfDeduction: calc.pfDeduction,
          esiDeduction: calc.esiDeduction,
          totalDeductions: calc.totalDeductions,
          netPayable: calc.netPayable,
          paidDays: payableDays,
          workingDays: totalDays,
          reason: null,
          status: isFutureMonth ? 'Not started' : 'Draft',
        },
      });
      createdCount += 1;
    }

    return { month: cleanMonth, createdCount, skippedCount };
  }

  async getAllMonthsSummary(companyId: string) {
    const records = await (this.prisma as any).payrollRecord.findMany({
      where: { companyId },
      select: { month: true, grossSalary: true, totalDeductions: true, netPayable: true, status: true },
    });

    const map = new Map<string, { month: string; employeeCount: number; totalGross: number; totalDeductions: number; totalNet: number; finalizedCount: number; draftCount: number }>();
    for (const r of records) {
      const m = String(r.month || '').trim();
      if (!m) continue;
      if (!map.has(m)) {
        map.set(m, { month: m, employeeCount: 0, totalGross: 0, totalDeductions: 0, totalNet: 0, finalizedCount: 0, draftCount: 0 });
      }
      const bucket = map.get(m)!;
      bucket.employeeCount += 1;
      bucket.totalGross += Number(r.grossSalary || 0);
      bucket.totalDeductions += Number(r.totalDeductions || 0);
      bucket.totalNet += Number(r.netPayable || 0);
      if (['Disbursed', 'Paid'].includes(String(r.status))) {
        bucket.finalizedCount += 1;
      } else {
        bucket.draftCount += 1;
      }
    }

    return Array.from(map.values()).map((b) => ({
      ...b,
      status: b.finalizedCount === 0 ? 'Draft' : b.draftCount === 0 ? 'Finalized' : 'Partly Finalized',
    }));
  }

  async onModuleInit() {
    try {
      // Auto-draft on startup disabled; payroll drafts are created only when HR clicks create.
    } catch (err: any) {
      this.logger.warn(`Startup monthly payroll draft catch-up skipped: ${err?.message || err}`);
    }
  }
}
