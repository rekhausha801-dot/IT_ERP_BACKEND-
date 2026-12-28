/* eslint-disable no-console */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('crypto');
const { PrismaClient } = require('@prisma/client');

function deriveKey(secret) {
  return createHash('sha256').update(secret).digest();
}

function decryptThreePart(value, key) {
  const parts = value.split(':');
  const iv = Buffer.from(parts[0], 'hex');
  const authTag = Buffer.from(parts[1], 'hex');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(Buffer.from(parts[2], 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

function encryptThreePart(plaintext, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const oldSecret = (process.env.OLD_JWT_SECRET || process.env.JWT_SECRET || '').trim();
  const newSecret = (process.env.BANK_ENCRYPTION_KEY || '').trim();

  if (!oldSecret) {
    throw new Error('OLD_JWT_SECRET (or JWT_SECRET) is required');
  }
  if (!newSecret) {
    throw new Error('BANK_ENCRYPTION_KEY is required');
  }
  if (oldSecret === newSecret) {
    throw new Error('BANK_ENCRYPTION_KEY must be different from OLD_JWT_SECRET');
  }

  const oldKey = deriveKey(oldSecret);
  const newKey = deriveKey(newSecret);
  const prisma = new PrismaClient();

  try {
    const rows = await prisma.employeeBankDetails.findMany({
      select: { id: true, accountNumberEncrypted: true },
      orderBy: { id: 'asc' },
    });

    const toUpdate = [];
    let alreadyNewKey = 0;
    let skippedLegacy = 0;
    let failed = 0;

    for (const row of rows) {
      const val = row.accountNumberEncrypted;
      if (!val || typeof val !== 'string' || val.split(':').length !== 3) {
        skippedLegacy++;
        continue;
      }

      try {
        decryptThreePart(val, newKey);
        alreadyNewKey++;
        continue;
      } catch {
        // Not encrypted with newKey yet; try oldKey
      }

      try {
        const plaintext = decryptThreePart(val, oldKey);
        toUpdate.push({
          id: row.id,
          oldCipher: val,
          newCipher: encryptThreePart(plaintext, newKey),
        });
      } catch {
        failed++;
      }
    }

    console.log(
      JSON.stringify({
        mode: apply ? 'apply' : 'dry-run',
        totalRows: rows.length,
        toReencrypt: toUpdate.length,
        alreadyNewKey,
        skippedLegacy,
        failedDecryption: failed,
      }),
    );

    if (failed > 0) {
      throw new Error(`Aborting: ${failed} row(s) failed decryption with both keys`);
    }

    if (!apply) {
      return;
    }

    const backupsDir = path.resolve(process.cwd(), 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupsDir, `bank-accounts-backup-${stamp}.json`);
    fs.writeFileSync(
      backupPath,
      JSON.stringify(
        rows.map((r) => ({ id: r.id, accountNumberEncrypted: r.accountNumberEncrypted })),
        null,
        2,
      ),
      'utf8',
    );
    console.log(`Backup written to ${path.relative(process.cwd(), backupPath)}`);

    if (toUpdate.length > 0) {
      await prisma.$transaction(
        toUpdate.map((item) =>
          prisma.employeeBankDetails.update({
            where: { id: item.id },
            data: { accountNumberEncrypted: item.newCipher },
          }),
        ),
      );
    }

    const verifyRows = await prisma.employeeBankDetails.findMany({
      select: { id: true, accountNumberEncrypted: true },
    });
    let verifiedNewKey = 0;
    let verifyFailed = 0;
    for (const row of verifyRows) {
      const val = row.accountNumberEncrypted;
      if (!val || typeof val !== 'string' || val.split(':').length !== 3) {
        continue;
      }
      try {
        decryptThreePart(val, newKey);
        verifiedNewKey++;
      } catch {
        verifyFailed++;
      }
    }

    console.log(
      JSON.stringify({
        verifiedNewKey,
        verifyFailed,
      }),
    );

    if (verifyFailed > 0) {
      throw new Error(`Post-migration verification failed for ${verifyFailed} row(s)`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
