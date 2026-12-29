-- Seed reports:view and reports:export permissions
INSERT INTO "permissions" ("id", "name", "module", "action", "description", "createdAt", "updatedAt")
VALUES
    (md5('reports:view'), 'reports:view', 'reports', 'view', 'view on Reports & Analysis', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (md5('reports:export'), 'reports:export', 'reports', 'export', 'export on Reports & Analysis', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("module", "action") DO NOTHING;

-- Grant reports:view and reports:export to SUPER_ADMIN, ADMIN, FINANCE, and PROJECT_MANAGER
INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
    md5(r."id" || ':' || p."id"),
    r."id",
    p."id",
    CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE UPPER(REPLACE(TRIM(r."name"), ' ', '_')) IN ('SUPER_ADMIN', 'ADMIN', 'FINANCE', 'PROJECT_MANAGER')
  AND p."module" = 'reports'
  AND p."action" IN ('view', 'export')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
