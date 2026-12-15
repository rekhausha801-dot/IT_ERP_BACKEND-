import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { EventCategory, EventPriority } from '@prisma/client';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsService } from './events.service';

describe('EventsService', () => {
  let service: EventsService;
  const mockUser: AuthenticatedUser = {
    id: 'user-1',
    email: 'user1@test.com',
    companyId: 'comp-1',
    roleId: 'role-1',
    roleName: 'Employee',
  };

  const mockUserDelegate = { findFirst: jest.fn(), count: jest.fn(), findMany: jest.fn() };
  const mockEventDelegate = {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  };
  const mockPrisma: Record<string, unknown> = {
    user: mockUserDelegate,
    department: { findFirst: jest.fn(), findMany: jest.fn() },
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    client: { findFirst: jest.fn(), findMany: jest.fn() },
    event: mockEventDelegate,
    eventParticipant: { createMany: jest.fn(), deleteMany: jest.fn() },
    eventReminder: { createMany: jest.fn() },
    eventActivityLog: { create: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn((cb: (tx: unknown) => Promise<unknown>): Promise<unknown> => cb(mockPrisma)),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new EventsService(mockPrisma as unknown as PrismaService);
  });

  it('throws BadRequestException when endTime is before startTime', async () => {
    await expect(
      service.create(mockUser, {
        title: 'Test Event',
        category: EventCategory.MEETING,
        eventType: 'Internal Meeting',
        priority: EventPriority.MEDIUM,
        date: '2026-12-15',
        startTime: '11:00',
        endTime: '10:00',
        organizerId: 'user-1',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException when organizer is not in company', async () => {
    mockUserDelegate.findFirst.mockResolvedValue(null);
    await expect(
      service.create(mockUser, {
        title: 'Test Event',
        category: EventCategory.MEETING,
        eventType: 'Internal Meeting',
        priority: EventPriority.MEDIUM,
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        organizerId: 'other-user',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws NotFoundException when event does not exist', async () => {
    mockEventDelegate.findFirst.mockResolvedValue(null);
    await expect(service.findOne(mockUser, 'missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('throws ForbiddenException when non-admin/non-owner tries to delete', async () => {
    mockEventDelegate.findFirst.mockResolvedValue({
      id: 'evt-1',
      companyId: 'comp-1',
      createdBy: 'other-user',
      organizerId: 'other-user',
      title: 'Other Event',
    });
    await expect(service.remove(mockUser, 'evt-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
