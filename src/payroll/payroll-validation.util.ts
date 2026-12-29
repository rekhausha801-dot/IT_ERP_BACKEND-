import { BadRequestException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const ACCOUNT_NUMBER_REGEX = /^\d{9,18}$/;

export const IFSC_BANK_PREFIX_MAP: Record<string, string[]> = {
  IOBA: ['indian overseas', 'iob'],
  SBIN: ['state bank of india', 'state bank', 'sbi'],
  HDFC: ['hdfc'],
  ICIC: ['icici'],
  UTIB: ['axis'],
  KKBK: ['kotak'],
  PUNB: ['punjab national', 'pnb'],
  BARB: ['bank of baroda', 'baroda', 'bob'],
  CNRB: ['canara'],
  UBIN: ['union bank'],
  IDIB: ['indian bank'],
  YESB: ['yes bank', 'yes'],
  INDB: ['indusind'],
  FDRL: ['federal'],
  KARB: ['karnataka'],
  KVBL: ['karur vysya', 'kvb'],
  TMBL: ['tamilnad mercantile', 'tmb'],
  CIUB: ['city union', 'cub'],
  IDFB: ['idfc'],
  BKID: ['bank of india', 'boi'],
  MAHB: ['bank of maharashtra', 'maharashtra'],
  PSIB: ['punjab & sind', 'punjab and sind'],
  UCBA: ['uco bank', 'uco'],
  CBIN: ['central bank of india', 'central bank'],
  AIRP: ['airtel payments', 'airtel'],
  PYTM: ['paytm'],
};

function getAesKey(secret?: string): Buffer {
  const effectiveSecret = secret || process.env.JWT_SECRET || 'default-erp-secret';
  return createHash('sha256').update(effectiveSecret).digest();
}

export function encryptBankAccount(accountNumber: string, secret?: string): string {
  const key = getAesKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(accountNumber, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptBankAccount(encrypted: string | null | undefined, secret?: string): string | null {
  if (!encrypted || typeof encrypted !== 'string') return null;
  const trimmed = encrypted.trim();
  if (!trimmed) return null;

  if (ACCOUNT_NUMBER_REGEX.test(trimmed)) {
    return trimmed;
  }

  const parts = trimmed.split(':');
  if (parts.length !== 3) {
    return null;
  }

  try {
    const key = getAesKey(secret);
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parts[2], 'hex')),
      decipher.final(),
    ]).toString('utf8').trim();
    return decrypted || null;
  } catch {
    return null;
  }
}

export function maskAccountNumber(encryptedOrPlain: string | null | undefined, secret?: string): string | null {
  if (!encryptedOrPlain || typeof encryptedOrPlain !== 'string') return null;
  const decrypted = decryptBankAccount(encryptedOrPlain, secret);
  if (!decrypted) return '****';
  return `****${decrypted.slice(-4)}`;
}

export function validateAccountNumber(accountNumber: string): string {
  const cleaned = String(accountNumber || '').trim();
  if (!ACCOUNT_NUMBER_REGEX.test(cleaned)) {
    throw new BadRequestException('Account number must be digits only and 9 to 18 characters long');
  }
  return cleaned;
}

export function validateIfscCode(ifscCode: string): string {
  const normalized = String(ifscCode || '').trim().toUpperCase();
  if (!IFSC_REGEX.test(normalized)) {
    throw new BadRequestException(
      'Invalid IFSC code format (must be 4 uppercase letters, 0, then 6 alphanumeric characters)',
    );
  }
  return normalized;
}

export function validateBankNameMatchesIfsc(
  bankName: string | null | undefined,
  ifscCode: string | null | undefined,
): void {
  const cleanBank = String(bankName || '').trim().toLowerCase();
  const cleanIfsc = String(ifscCode || '').trim().toUpperCase();
  if (!cleanBank || !cleanIfsc) return;

  const prefix = cleanIfsc.slice(0, 4);
  const expectedKeywords = IFSC_BANK_PREFIX_MAP[prefix];
  if (expectedKeywords) {
    const matchesExpected = expectedKeywords.some((kw) => cleanBank.includes(kw));
    if (!matchesExpected) {
      throw new BadRequestException(
        `Bank name "${bankName}" does not match IFSC prefix "${prefix}"`,
      );
    }
    return;
  }

  for (const [knownPrefix, keywords] of Object.entries(IFSC_BANK_PREFIX_MAP)) {
    if (keywords.some((kw) => cleanBank.includes(kw)) && knownPrefix !== prefix) {
      throw new BadRequestException(
        `Bank name "${bankName}" requires IFSC prefix "${knownPrefix}", but received "${prefix}"`,
      );
    }
  }
}

export function detectBankWarnings(params: {
  employeeName: string;
  accountHolderName?: string | null;
  decryptedAccountNumber?: string | null;
  otherEmployees: Array<{
    employeeCode: string;
    name: string;
    accountHolderName?: string | null;
    decryptedAccountNumber?: string | null;
  }>;
}): { warnings: string[]; requiresHrVerification: boolean } {
  const warnings: string[] = [];
  const norm = (s?: string | null) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

  const empNorm = norm(params.employeeName);
  const holderNorm = norm(params.accountHolderName);
  if (holderNorm && empNorm && holderNorm !== empNorm) {
    warnings.push(`Account holder "${params.accountHolderName}" differs from employee name "${params.employeeName}"`);
  }

  if (params.decryptedAccountNumber) {
    const dupAcc = params.otherEmployees.filter(
      (o) => o.decryptedAccountNumber && o.decryptedAccountNumber === params.decryptedAccountNumber,
    );
    if (dupAcc.length > 0) {
      warnings.push(
        `Account number is also used by: ${dupAcc.map((d) => `${d.name} (${d.employeeCode})`).join(', ')}`,
      );
    }
  }

  if (holderNorm) {
    const dupHolder = params.otherEmployees.filter(
      (o) => o.accountHolderName && norm(o.accountHolderName) === holderNorm,
    );
    if (dupHolder.length > 0) {
      warnings.push(
        `Account holder "${params.accountHolderName}" is shared with: ${dupHolder.map((d) => `${d.name} (${d.employeeCode})`).join(', ')}`,
      );
    }
  }

  return {
    warnings,
    requiresHrVerification: warnings.length > 0,
  };
}

export function computeExpectedAnnualCtc(params: {
  basic: number;
  hra: number;
  allowances?: number;
  employerPf?: number;
  employerEsi?: number;
  otherAnnualComponents?: number;
}): number {
  const monthlyTotal =
    Number(params.basic || 0) +
    Number(params.hra || 0) +
    Number(params.allowances || 0) +
    Number(params.employerPf || 0) +
    Number(params.employerEsi || 0);
  return Math.round(monthlyTotal * 12 + Number(params.otherAnnualComponents || 0));
}

export function validateAnnualCtc(params: {
  basic: number;
  hra: number;
  allowances?: number;
  employerPf?: number;
  employerEsi?: number;
  otherAnnualComponents?: number;
  annualCtc: number;
  tolerance?: number;
}): {
  expectedAnnualCtc: number;
  enteredAnnualCtc: number;
  difference: number;
  ctcMismatch: boolean;
} {
  const expectedAnnualCtc = computeExpectedAnnualCtc(params);
  const enteredAnnualCtc = Math.round(Number(params.annualCtc || 0));
  const difference = enteredAnnualCtc - expectedAnnualCtc;
  const tolerance = params.tolerance ?? 12;
  const ctcMismatch = enteredAnnualCtc > 0 && Math.abs(difference) > tolerance;
  return { expectedAnnualCtc, enteredAnnualCtc, difference, ctcMismatch };
}

export type TamilNaduLocalBody = 'CHENNAI' | 'MUNICIPAL_CORP' | 'MUNICIPALITY' | 'TOWN_PANCHAYAT';

export interface PtSlab {
  minHalfYearlyGross: number;
  maxHalfYearlyGross: number | null;
  amount: number;
  townPanchayatAmount?: number;
}

export const DEFAULT_TN_PT_SLABS: PtSlab[] = [
  { minHalfYearlyGross: 0, maxHalfYearlyGross: 21000, amount: 0, townPanchayatAmount: 0 },
  { minHalfYearlyGross: 21001, maxHalfYearlyGross: 30000, amount: 135, townPanchayatAmount: 100 },
  { minHalfYearlyGross: 30001, maxHalfYearlyGross: 45000, amount: 315, townPanchayatAmount: 315 },
  { minHalfYearlyGross: 45001, maxHalfYearlyGross: 60000, amount: 690, townPanchayatAmount: 690 },
  { minHalfYearlyGross: 60001, maxHalfYearlyGross: 75000, amount: 1025, townPanchayatAmount: 1025 },
  { minHalfYearlyGross: 75001, maxHalfYearlyGross: null, amount: 1250, townPanchayatAmount: 1250 },
];

export function computeTamilNaduPt(params: {
  halfYearlyGross: number;
  localBody?: TamilNaduLocalBody;
  configured?: boolean;
  slabs?: PtSlab[];
}): { monthlyPt: number; halfYearlyPt: number; configured: boolean } {
  if (!params.configured) {
    return { monthlyPt: 0, halfYearlyPt: 0, configured: false };
  }
  const g = Number(params.halfYearlyGross || 0);
  const body = params.localBody || 'CHENNAI';
  const slabs = params.slabs && params.slabs.length > 0 ? params.slabs : DEFAULT_TN_PT_SLABS;
  const matched = slabs.find(
    (s) => g >= s.minHalfYearlyGross && (s.maxHalfYearlyGross === null || g <= s.maxHalfYearlyGross),
  );
  const halfYearlyPt = matched
    ? body === 'TOWN_PANCHAYAT' && matched.townPanchayatAmount !== undefined
      ? matched.townPanchayatAmount
      : matched.amount
    : 0;

  return {
    monthlyPt: Math.round(halfYearlyPt / 6),
    halfYearlyPt,
    configured: true,
  };
}

export function computeRemainingFyMonths(monthStart: Date): number {
  // Indian FY: April (month 3) = 12 months left ... December (month 11) = 4, January (0) = 3, Feb (1) = 2, Mar (2) = 1
  const m = monthStart.getUTCMonth();
  return m >= 3 ? 15 - m : 3 - m;
}

export function computeNewRegimeTds(params: {
  projectedAnnualGross: number;
  remainingMonths: number;
  tdsAlreadyDeducted?: number;
  configured?: boolean;
}): {
  monthlyTds: number;
  annualTax: number;
  taxableIncome: number;
  configured: boolean;
} {
  if (!params.configured) {
    return { monthlyTds: 0, annualTax: 0, taxableIncome: 0, configured: false };
  }

  const standardDeduction = 75000;
  const taxableIncome = Math.max(0, Number(params.projectedAnnualGross || 0) - standardDeduction);

  // FY 2025-26 New Regime slabs
  let slabTax = 0;
  const slabs: Array<[number, number, number]> = [
    [400000, 800000, 0.05],
    [800000, 1200000, 0.1],
    [1200000, 1600000, 0.15],
    [1600000, 2000000, 0.2],
    [2000000, 2400000, 0.25],
    [2400000, Infinity, 0.3],
  ];
  for (const [low, high, rate] of slabs) {
    if (taxableIncome > low) {
      slabTax += (Math.min(taxableIncome, high) - low) * rate;
    }
  }

  // Section 87A rebate up to Rs 12,00,000 taxable income + marginal relief above Rs 12,00,000
  let taxAfterRebate = slabTax;
  if (taxableIncome <= 1200000) {
    taxAfterRebate = 0;
  } else {
    const excessOver12L = taxableIncome - 1200000;
    taxAfterRebate = Math.min(slabTax, excessOver12L);
  }

  const annualTax = Math.round(taxAfterRebate * 1.04); // 4% Health & Education Cess
  const months = Math.max(1, Number(params.remainingMonths || 1));
  const remainingTax = Math.max(0, annualTax - Number(params.tdsAlreadyDeducted || 0));
  const monthlyTds = Math.round(remainingTax / months);

  return {
    monthlyTds,
    annualTax,
    taxableIncome,
    configured: true,
  };
}
