import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';
import configuration from './config/configuration';
import { validationSchema } from './config/validation.schema';
import { PrismaModule } from './prisma/prisma.module';
import { MailModule } from './mail/mail.module';
import { AuthModule } from './auth/auth.module';
import { EmployeesModule } from './employees/employees.module';
import { EventsModule } from './modules/events/events.module';
import { SuperAdminModule } from './super-admin/super-admin.module';
import { AttendanceModule } from './attendance/attendance.module';
import { PermissionsModule } from './permissions/permissions.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ShiftsModule } from './shifts/shifts.module';
import { ClientDashboardModule } from './client-dashboard/client-dashboard.module';
import { ClientsModule } from './clients/clients.module';
import { EnquiriesModule } from './enquiries/enquiries.module';
import { FollowUpsModule } from './follow-ups/follow-ups.module';
import { MilestonesModule } from './milestones/milestones.module';
import { TasksModule } from './tasks/tasks.module';
import { ProjectDashboardModule } from './project-dashboard/project-dashboard.module';
import { ResourceAllocationsModule } from './resource-allocations/resource-allocations.module';
import { ClientPaymentsModule } from './client-payments/client-payments.module';
import { ClientInvoicesModule } from './client-invoices/client-invoices.module';
import { ClientReportsModule } from './client-reports/client-reports.module';
import { AccountsReceivableModule } from './accounts-receivable/accounts-receivable.module';
import { PayslipsModule } from './payslips/payslips.module';
import { AssetsModule } from './assets/assets.module';
import { ClientRequirementsModule } from './client-requirements/client-requirements.module';
import { ProjectsModule } from './projects/projects.module';
import { EmployeeSelfServiceModule } from './employee-self-service/employee-self-service.module';
import { RecruitmentModule } from './recruitment/recruitment.module';
import { PayrollModule } from './payroll/payroll.module';
import { CompanyProfileModule } from './company-profile/company-profile.module';
import { RbacModule } from './rbac/rbac.module';
import { UsersModule } from './users/users.module';
import { BranchesModule } from './branches/branches.module';
import { TaxSettingsModule } from './tax-settings/tax-settings.module';
import { PaymentSettingsModule } from './payment-settings/payment-settings.module';
import { NotificationSettingsModule } from './notification-settings/notification-settings.module';
import { AuditLogsModule } from './audit-logs/audit-logs.module';
import { ExpenseClaimsModule } from './expense-claims/expense-claims.module';
import { FinancialReportsModule } from './financial-reports/financial-reports.module';
import { PerformanceModule } from './performance/performance.module';
import { ReportsModule } from './reports/reports.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema,
    }),
    PrismaModule,
    MailModule,
    AuthModule,
    EmployeesModule,
    EventsModule,
    SuperAdminModule,
    AttendanceModule,
    PermissionsModule,
    NotificationsModule,
    ShiftsModule,
    ClientDashboardModule,
    ClientsModule,
    EnquiriesModule,
    FollowUpsModule,
    MilestonesModule,
    TasksModule,
    ProjectDashboardModule,
    ResourceAllocationsModule,
    ClientPaymentsModule,
    ClientInvoicesModule,
    ClientReportsModule,
    AccountsReceivableModule,
    PayslipsModule,
    AssetsModule,
    ClientRequirementsModule,
    ProjectsModule,
    EmployeeSelfServiceModule,
    RecruitmentModule,
    PayrollModule,
    CompanyProfileModule,
    RbacModule,
    UsersModule,
    BranchesModule,
    TaxSettingsModule,
    PaymentSettingsModule,
    NotificationSettingsModule,
    AuditLogsModule,
    ExpenseClaimsModule,
    FinancialReportsModule,
    PerformanceModule,
    ReportsModule,
  ],
})
export class AppModule { }
