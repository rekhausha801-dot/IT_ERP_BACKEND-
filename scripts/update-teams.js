const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const companyId = '9d84eb21-44fb-42a0-91a2-cc418714d0d1';
const newTeams = ['Frontend Team', 'Backend Team', 'QA & Testing Team', 'DevOps Team'];

async function main() {
  const teams = await prisma.team.findMany({
    where: { companyId },
    include: { _count: { select: { members: true } } },
  });
  console.log('BEFORE:', teams.map((t) => t.name));

  for (const team of teams.filter((t) => t.name.toLowerCase() === 'uuyy')) {
    const employees = await prisma.employee.count({ where: { teamId: team.id } });
    const { members } = team._count;
    if (employees || members) {
      console.log('uuyy is in use, not deleted:', { employees, members });
    } else {
      await prisma.team.delete({ where: { id: team.id } });
      console.log('Deleted uuyy');
    }
  }

  for (const name of newTeams) {
    if (!teams.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      await prisma.team.create({ data: { companyId, name } });
    }
  }

  const after = await prisma.team.findMany({ where: { companyId }, orderBy: { name: 'asc' } });
  console.log('AFTER:', after.map((t) => t.name));
}

main().catch(console.error).finally(() => prisma.$disconnect());
