require('dotenv/config');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function main() {
  const permissionDefs = [
    {
      module: 'finance',
      action: 'view',
      name: 'finance:view',
      description: 'View financial reports and finance module',
    },
    {
      module: 'expenses',
      action: 'view',
      name: 'expenses:view',
      description: 'View expense claims',
    },
    {
      module: 'expenses',
      action: 'create',
      name: 'expenses:create',
      description: 'File expense claims',
    },
    {
      module: 'expenses',
      action: 'approve',
      name: 'expenses:approve',
      description: 'Approve or reject expense claims',
    },
    {
      module: 'expenses',
      action: 'edit',
      name: 'expenses:edit',
      description: 'Mark approved expense claims as paid',
    },
  ];

  const permIdByName = new Map();
  for (const def of permissionDefs) {
    const perm = await prisma.permission.upsert({
      where: { module_action: { module: def.module, action: def.action } },
      update: { description: def.description },
      create: def,
    });
    permIdByName.set(def.name, perm.id);
  }

  const roleGrants = {
    SUPER_ADMIN: [
      'finance:view',
      'expenses:view',
      'expenses:create',
      'expenses:approve',
      'expenses:edit',
    ],
    ADMIN: [
      'finance:view',
      'expenses:view',
      'expenses:create',
      'expenses:approve',
      'expenses:edit',
    ],
    FINANCE: [
      'finance:view',
      'expenses:view',
      'expenses:create',
      'expenses:approve',
      'expenses:edit',
    ],
    HR_MANAGER: ['expenses:view', 'expenses:create', 'expenses:approve'],
    PROJECT_MANAGER: ['expenses:view', 'expenses:create'],
    EMPLOYEE: ['expenses:view', 'expenses:create'],
  };

  const roles = await prisma.role.findMany({ select: { id: true, name: true } });
  for (const role of roles) {
    const norm = role.name.trim().toUpperCase().replace(/\s+/g, '_');
    const grants = roleGrants[norm];
    if (!grants) continue;
    for (const permName of grants) {
      const permissionId = permIdByName.get(permName);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
