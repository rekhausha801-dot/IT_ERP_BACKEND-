const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const emp = await prisma.employee.findFirst({
    where: { employeeCode: 'EMP-057', companyId: '9d84eb21-44fb-42a0-91a2-cc418714d0d1' },
    select: { id: true },
  });
  if (!emp) return console.log('EMP-057 not found');

  const rows = await prisma.attendance.findMany({
    where: { employeeId: emp.id },
    orderBy: { date: 'desc' },
    take: 3,
  });
  console.log(rows);
}

main().catch((e) => console.error(e.message)).finally(() => prisma.$disconnect());
