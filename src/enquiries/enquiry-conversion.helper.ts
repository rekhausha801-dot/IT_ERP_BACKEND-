import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export async function convertEnquiryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  enquiryId: string,
  options?: {
    managerId?: string | null;
    actor?: { id?: string; roleName?: string } | null;
  },
) {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM "public"."enquiries"
    WHERE id = ${enquiryId}
      AND "companyId" = ${companyId}
    FOR UPDATE
  `;
  if (!locked.length) {
    throw new NotFoundException('Enquiry not found in this company');
  }

  const enq = await tx.enquiry.findFirst({
    where: { id: enquiryId, companyId },
  });
  if (!enq) {
    throw new NotFoundException('Enquiry not found in this company');
  }

  let project: any = null;
  let alreadyConverted = false;

  if (!enq.convertedProjectId) {
    if (!enq.clientId) {
      throw new BadRequestException(
        'Please select a client for this enquiry before converting to a project',
      );
    }

    const actorRole = String(options?.actor?.roleName || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '_');
    const candidateManagerId =
      options?.managerId?.trim() ||
      (actorRole === 'PROJECT_MANAGER' ? options?.actor?.id : undefined);

    if (!candidateManagerId) {
      throw new BadRequestException(
        'Please select a Project Manager to convert this enquiry to a project',
      );
    }

    const managerUser = await tx.user.findFirst({
      where: { id: candidateManagerId, companyId, isActive: true },
      select: { id: true },
    });
    if (!managerUser) {
      throw new BadRequestException(
        'Selected Project Manager must be an active user in your company',
      );
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`;
    const lastProject = await tx.project.findFirst({
      where: { companyId, code: { startsWith: 'PRJ-' } },
      orderBy: { code: 'desc' },
      select: { code: true },
    });
    const lastNum = lastProject?.code
      ? parseInt(lastProject.code.replace('PRJ-', ''), 10) || 0
      : 0;
    const code = `PRJ-${String(lastNum + 1).padStart(4, '0')}`;

    project = await tx.project.create({
      data: {
        companyId,
        clientId: enq.clientId,
        managerId: managerUser.id,
        code,
        name: enq.subject,
        description: enq.requirements ?? null,
        projectValue: null,
        startDate: null,
        deadline: null,
        status: 'Active',
        priority: 'Medium',
        paymentStatus: 'Pending',
        isActive: true,
      },
    });

    await tx.enquiry.update({
      where: { id: enq.id },
      data: { status: 'CONVERTED', convertedProjectId: project.id },
    });
  } else {
    alreadyConverted = true;
    await tx.enquiry.update({
      where: { id: enq.id },
      data: { status: 'CONVERTED' },
    });
    project = await tx.project.findFirst({
      where: { id: enq.convertedProjectId, companyId },
    });
  }

  if (project?.id) {
    await tx.followUp.updateMany({
      where: {
        companyId,
        enquiryId: enq.id,
        status: 'PENDING',
      },
      data: { status: 'COMPLETED', projectId: project.id },
    });
    await tx.followUp.updateMany({
      where: {
        companyId,
        enquiryId: enq.id,
        projectId: null,
      },
      data: { projectId: project.id },
    });
  }

  return { project, alreadyConverted };
}
