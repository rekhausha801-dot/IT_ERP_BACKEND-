import { EmployeesService } from './employees.service';

describe('EmployeesService relievingDate', () => {
  it('sets, clears (null), and omits relievingDate in update()', async () => {
    const updateMock = jest.fn().mockResolvedValue({ id: 'e1' });
    const prisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'e1', companyId: 'c1', userId: 'u1' }),
        update: updateMock,
      },
    };
    const svc = new EmployeesService(prisma, {} as any, {} as any);

    await svc.update('c1', 'e1', { relievingDate: '2026-12-10' } as any);
    expect(updateMock.mock.calls[0][0].data.relievingDate).toEqual(new Date('2026-12-10'));

    await svc.update('c1', 'e1', { relievingDate: null } as any);
    expect(updateMock.mock.calls[1][0].data.relievingDate).toBeNull();

    await svc.update('c1', 'e1', { firstName: 'Updated' } as any);
    expect(updateMock.mock.calls[2][0].data).not.toHaveProperty('relievingDate');

    await svc.update('c1', 'e1', {
      previousCompany: null,
      previousDesignation: null,
      probationStartDate: null,
      probationEndDate: null,
      relievingDate: null,
      confirmationDate: null,
      noticePeriod: null,
    } as any);
    expect(updateMock).toHaveBeenCalledTimes(4);
  });
});
