import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
const { diskStorage } = require('multer');
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator';
import { RequirePermission } from '../rbac/decorators/require-permission.decorator';
import { Roles } from '../rbac/decorators/roles.decorator';
import { PermissionGuard } from '../rbac/guards/permission.guard';
import { RolesGuard } from '../rbac/guards/roles.guard';
import {
  CreateExpenseClaimDto,
  RejectExpenseClaimDto,
} from './dto/expense-claim.dto';
import { ExpenseClaimsService } from './expense-claims.service';

const BILL_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'expense-bills');
const ALLOWED_BILL_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

@ApiTags('Expense Claims')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionGuard)
@Controller('expense-claims')
export class ExpenseClaimsController {
  constructor(private readonly expenseClaimsService: ExpenseClaimsService) {}

  @Get()
  @Roles(
    'SUPER_ADMIN',
    'ADMIN',
    'COMPANY_ADMIN',
    'FINANCE',
    'HR_MANAGER',
    'PROJECT_MANAGER',
    'EMPLOYEE',
    'TEAM_LEAD',
  )
  @RequirePermission('expenses', 'view')
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.expenseClaimsService.findAll(user);
  }

  @Get(':id/bill')
  @Roles(
    'SUPER_ADMIN',
    'ADMIN',
    'COMPANY_ADMIN',
    'FINANCE',
    'HR_MANAGER',
    'PROJECT_MANAGER',
    'EMPLOYEE',
    'TEAM_LEAD',
  )
  @RequirePermission('expenses', 'view')
  async downloadBill(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const bill = await this.expenseClaimsService.getBillFile(user, id);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${bill.fileName.replace(/"/g, '')}"`,
    );
    return res.sendFile(bill.filePath);
  }

  @Post()
  @Roles(
    'SUPER_ADMIN',
    'ADMIN',
    'COMPANY_ADMIN',
    'FINANCE',
    'HR_MANAGER',
    'PROJECT_MANAGER',
    'EMPLOYEE',
    'TEAM_LEAD',
  )
  @RequirePermission('expenses', 'create')
  @UseInterceptors(
    FileInterceptor('bill', {
      storage: diskStorage({
        destination: (_req: any, _file: any, cb: any) => {
          fs.mkdirSync(BILL_UPLOAD_DIR, { recursive: true });
          cb(null, BILL_UPLOAD_DIR);
        },
        filename: (_req: any, file: any, cb: any) => {
          const ext = path.extname(file.originalname).toLowerCase();
          const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
          cb(null, unique);
        },
      }),
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!ALLOWED_BILL_EXTENSIONS.has(ext)) {
          return cb(
            new BadRequestException(
              'Invalid bill file type. Allowed: PDF, JPG, JPEG, PNG, WEBP',
            ),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateExpenseClaimDto,
    @UploadedFile()
    file?: {
      originalname: string;
      mimetype: string;
      size: number;
      path: string;
    },
  ) {
    return this.expenseClaimsService.create(user, dto, file);
  }

  @Patch(':id/approve')
  @Roles('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'FINANCE', 'HR_MANAGER')
  @RequirePermission('expenses', 'approve')
  approve(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenseClaimsService.approve(user, id);
  }

  @Patch(':id/reject')
  @Roles('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'FINANCE', 'HR_MANAGER')
  @RequirePermission('expenses', 'approve')
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RejectExpenseClaimDto,
  ) {
    return this.expenseClaimsService.reject(user, id, dto);
  }

  @Patch(':id/mark-paid')
  @Roles('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'FINANCE')
  @RequirePermission('expenses', 'edit')
  markPaid(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenseClaimsService.markPaid(user, id);
  }
}
