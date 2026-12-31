const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const companyId = '9d84eb21-44fb-42a0-91a2-cc418714d0d1';
const name = 'Accounts';

async function main() {
  const existing = await prisma.designation.findFirst({
    where: {
      companyId,
      name: { equals: name, mode: 'insensitive' },
    },
  });

  if (existing) {
    if (!existing.isActive) {
      await prisma.designation.update({
        where: { id: existing.id },
        data: { isActive: true },
      });
      console.log('Reactivated designation:', existing.name);
    } else {
      console.log('Designation already exists:', existing.name);
    }
    return;
  }

  const created = await prisma.designation.create({
    data: { companyId, name, isActive: true },
  });
  console.log('Created designation:', created.name);
}

main()
  .catch((e) => console.error(e.message))
  .finally(() => prisma.$disconnect());
