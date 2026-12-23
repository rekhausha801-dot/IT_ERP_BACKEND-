import { Request } from 'express';

export function extractClientIp(req?: Request): string | null {
  if (!req) return null;
  if (process.env.TRUST_PROXY === 'true') {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    if (Array.isArray(forwarded) && forwarded.length > 0) {
      return forwarded[0].split(',')[0].trim();
    }
  }
  return req.ip || req.socket?.remoteAddress || null;
}
