import { BadRequestException, ConflictException } from '@nestjs/common';
import { AssetsService } from './assets.service';

describe('AssetsService (Retire & Double Assignment Guards)', () => {
  const companyId = 'comp-1';
  const assetId = 'asset-1';
  const employeeId = 'emp-1';

  it('blocks retireHardware when an active assignment (returnedDate is null) exists', async () => {
    const prismaMock = {
      hardwareAsset: {
        findFirst: jest.fn().mockResolvedValue({
          id: assetId,
          companyId,
          status: 'Assigned',
          assignments: [{ id: 'asn-1' }],
        }),
        update: jest.fn(),
      },
    } as any;

    const service = new AssetsService(prismaMock);

    await expect(service.retireHardware(companyId, assetId)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.retireHardware(companyId, assetId)).rejects.toThrow(
      'Cannot retire an asset that is currently assigned. Mark it returned first.',
    );
    expect(prismaMock.hardwareAsset.update).not.toHaveBeenCalled();
  });

  it('blocks updateHardware with status Retired when an active assignment exists', async () => {
    const prismaMock = {
      hardwareAsset: {
        findFirst: jest.fn().mockResolvedValue({
          id: assetId,
          companyId,
          status: 'Assigned',
          assignments: [{ id: 'asn-1' }],
        }),
        update: jest.fn(),
      },
    } as any;

    const service = new AssetsService(prismaMock);

    await expect(
      service.updateHardware(companyId, assetId, { status: 'Retired' }),
    ).rejects.toThrow(BadRequestException);
    expect(prismaMock.hardwareAsset.update).not.toHaveBeenCalled();
  });

  it('blocks double assignment when asset already has an active assignment (returnedDate is null)', async () => {
    const txMock = {
      hardwareAsset: {
        findFirst: jest.fn().mockResolvedValue({
          id: assetId,
          companyId,
          status: 'Assigned',
        }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: employeeId,
          companyId,
          isActive: true,
        }),
      },
      assetAssignment: {
        findFirst: jest.fn().mockResolvedValue({ id: 'asn-existing' }),
        create: jest.fn(),
      },
    };
    const prismaMock = {
      $transaction: jest.fn((cb: (tx: any) => any) => cb(txMock)),
    } as any;

    const service = new AssetsService(prismaMock);

    await expect(
      service.createAssignment(companyId, 'admin@test.com', {
        assetId,
        employeeId,
        assignedDate: '2026-12-24',
      }),
    ).rejects.toThrow(ConflictException);
    expect(txMock.assetAssignment.create).not.toHaveBeenCalled();
  });

  it('blocks assigning Retired or Under Repair assets', async () => {
    for (const status of ['Retired', 'Under Repair']) {
      const txMock = {
        hardwareAsset: {
          findFirst: jest.fn().mockResolvedValue({
            id: assetId,
            companyId,
            status,
          }),
        },
      };
      const prismaMock = {
        $transaction: jest.fn((cb: (tx: any) => any) => cb(txMock)),
      } as any;

      const service = new AssetsService(prismaMock);

      await expect(
        service.createAssignment(companyId, 'admin@test.com', {
          assetId,
          employeeId,
          assignedDate: '2026-12-24',
        }),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('sets hardware asset to Under Repair when maintenance is created with In Progress', async () => {
    const txMock = {
      hardwareAsset: {
        findFirst: jest.fn().mockResolvedValue({
          id: assetId,
          companyId,
          status: 'In Stock',
        }),
        update: jest.fn().mockResolvedValue({ id: assetId, status: 'Under Repair' }),
      },
      assetMaintenance: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({
          id: 'mnt-1',
          maintenanceCode: 'MNT-0001',
          assetId,
          vendor: 'AppleCare',
          serviceType: 'Warranty Claim',
          owner: 'IT Admin',
          serviceDate: new Date('2026-12-24'),
          nextDueDate: null,
          repairCost: 0,
          status: 'In Progress',
          notes: 'TEST',
          asset: { assetCode: 'HW-0001', title: 'MacBook' },
        }),
      },
    };
    const prismaMock = {
      $transaction: jest.fn((cb: (tx: any) => any) => cb(txMock)),
    } as any;

    const service = new AssetsService(prismaMock);
    const res = await service.createMaintenance(companyId, {
      assetId,
      vendor: 'AppleCare',
      serviceType: 'Warranty Claim',
      serviceDate: '2026-12-24',
      repairCost: 0,
      status: 'In Progress',
    });

    expect(res?.status).toBe('In Progress');
    expect(txMock.hardwareAsset.update).toHaveBeenCalledWith({
      where: { id: assetId },
      data: { status: 'Under Repair' },
    });
  });

  it('restores Under Repair hardware to Assigned or In Stock when maintenance is Completed', async () => {
    for (const hasAssignment of [true, false]) {
      const txMock = {
        assetMaintenance: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'mnt-1',
            assetId,
            companyId,
            status: 'In Progress',
            asset: {
              id: assetId,
              status: 'Under Repair',
              assignments: hasAssignment ? [{ id: 'asn-1' }] : [],
            },
          }),
          update: jest.fn().mockResolvedValue({
            id: 'mnt-1',
            maintenanceCode: 'MNT-0001',
            assetId,
            vendor: 'AppleCare',
            serviceType: 'Warranty Claim',
            owner: 'IT Admin',
            serviceDate: new Date('2026-12-24'),
            nextDueDate: null,
            repairCost: 500,
            status: 'Completed',
            notes: '',
            asset: { assetCode: 'HW-0001', title: 'MacBook' },
          }),
        },
        hardwareAsset: {
          update: jest.fn().mockResolvedValue({ id: assetId }),
        },
      };
      const prismaMock = {
        $transaction: jest.fn((cb: (tx: any) => any) => cb(txMock)),
      } as any;

      const service = new AssetsService(prismaMock);
      const res = await service.updateMaintenance(companyId, 'mnt-1', {
        status: 'Completed',
      });

      expect(res.status).toBe('Completed');
      expect(txMock.hardwareAsset.update).toHaveBeenCalledWith({
        where: { id: assetId },
        data: { status: hasAssignment ? 'Assigned' : 'In Stock' },
      });
    }
  });
});
