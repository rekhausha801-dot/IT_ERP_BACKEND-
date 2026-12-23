import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export async function convertEnquiryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  enquiryId: string,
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
  if (!enq.convertedProjectId) {
    if (!enq.clientId) {
      throw new BadRequestException(
        'Please link a client to this enquiry before converting to a project',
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
        code,
        name: enq.subject,
        description: enq.requirements ?? null,
        startDate: enq.followUpDate ?? new Date(),
        status: 'Active',
        priority: 'Medium',
        paymentStatus: 'Pending',
      },
    });

    await tx.enquiry.update({
      where: { id: enq.id },
      data: { status: 'CONVERTED', convertedProjectId: project.id },
    });
  } else {
    await tx.enquiry.update({
      where: { id: enq.id },
      data: { status: 'CONVERTED' },
    });
    project = await tx.project.findFirst({
      where: { id: enq.convertedProjectId, companyId },
    });
  }

  await tx.followUp.updateMany({
    where: {
      companyId,
      enquiryId: enq.id,
      status: 'PENDING',
    },
    data: { status: 'COMPLETED' },
  });

  return project;
}
