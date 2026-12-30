import { AttendanceService } from './attendance.service';

describe('AttendanceService.getHrRegister hours calculation', () => {
  const makeService = (attendanceRow: any) => {
    const prisma: any = {
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'emp-1',
            employeeCode: 'EMP-040',
            firstName: 'Test',
            lastName: 'User',
            department: { id: 'd1', name: 'Engineering' },
          },
        ]),
      },
      attendance: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce(attendanceRow ? [attendanceRow] : [])
          .mockResolvedValueOnce([]),
      },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      employeeShift: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return new AttendanceService(prisma);
  };

  it('same-minute punch shows 0h 0m for Gross and Net', async () => {
    const svc = makeService({
      employeeId: 'emp-1',
      date: new Date('2026-12-30T00:00:00.000Z'),
      checkIn: new Date('2026-12-30T10:11:00.000Z'),
      checkOut: new Date('2026-12-30T10:11:00.000Z'),
      otIn: null,
      otOut: null,
      lunchDuration: 0,
      teaBreakDuration: 0,
      breakDuration: 0,
      status: 'PRESENT',
      source: 'Web Portal',
    });
    const res = await svc.getHrRegister('comp-1', { date: '2026-12-30' });
    expect(res.daily[0].grossHours).toBe('0h 0m');
    expect(res.daily[0].netHours).toBe('0h 0m');
    expect(res.daily[0].otHours).toBe('0h 0m');
    expect(res.daily[0].overallHours).toBe('0h 0m');
  });

  it('1 minute OT shows 0h 1m for OT and Overall', async () => {
    const svc = makeService({
      employeeId: 'emp-1',
      date: new Date('2026-12-30T00:00:00.000Z'),
      checkIn: new Date('2026-12-30T10:11:00.000Z'),
      checkOut: new Date('2026-12-30T10:11:00.000Z'),
      otIn: new Date('2026-12-30T10:11:00.000Z'),
      otOut: new Date('2026-12-30T10:12:00.000Z'),
      lunchDuration: 0,
      teaBreakDuration: 0,
      breakDuration: 0,
      status: 'PRESENT',
      source: 'Web Portal',
    });
    const res = await svc.getHrRegister('comp-1', { date: '2026-12-30' });
    expect(res.daily[0].otHours).toBe('0h 1m');
    expect(res.daily[0].overallHours).toBe('0h 1m');
  });

  it('missing punch out shows -- for Gross and Net', async () => {
    const svc = makeService({
      employeeId: 'emp-1',
      date: new Date('2026-12-30T00:00:00.000Z'),
      checkIn: new Date('2026-12-30T10:11:00.000Z'),
      checkOut: null,
      otIn: null,
      otOut: null,
      lunchDuration: 0,
      teaBreakDuration: 0,
      breakDuration: 0,
      status: 'PRESENT',
      source: 'Web Portal',
    });
    const res = await svc.getHrRegister('comp-1', { date: '2026-12-30' });
    expect(res.daily[0].grossHours).toBe('--');
    expect(res.daily[0].netHours).toBe('--');
  });

  it('breaks longer than work time clamps Net to 0h 0m', async () => {
    const svc = makeService({
      employeeId: 'emp-1',
      date: new Date('2026-12-30T00:00:00.000Z'),
      checkIn: new Date('2026-12-30T10:00:00.000Z'),
      checkOut: new Date('2026-12-30T10:10:00.000Z'),
      otIn: null,
      otOut: null,
      lunchDuration: 30,
      teaBreakDuration: 15,
      breakDuration: 45,
      status: 'PRESENT',
      source: 'Web Portal',
    });
    const res = await svc.getHrRegister('comp-1', { date: '2026-12-30' });
    expect(res.daily[0].grossHours).toBe('0h 10m');
    expect(res.daily[0].netHours).toBe('0h 0m');
  });
});
