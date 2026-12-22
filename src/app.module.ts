import { Module } from '@nestjs/common';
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
import { ShiftsModule } from './shifts/shifts.module';
import { ClientDashboardModule } from './client-dashboard/client-dashboard.module';
import { ClientsModule } from './clients/clients.module';
import { EnquiriesModule } from './enquiries/enquiries.module';
import { FollowUpsModule } from './follow-ups/follow-ups.module';
import { MilestonesModule } from './milestones/milestones.module';
import { TasksModule } from './tasks/tasks.module';
import { ProjectDashboardModule } from './project-dashboard/project-dashboard.module';
import { ProjectsModule } from './projects/projects.module';
import { CompanyProfileModule } from './company-profile/company-profile.module';
import { RbacModule } from './rbac/rbac.module';
import { UsersModule } from './users/users.module';
import { BranchesModule } from './branches/branches.module';
import { TaxSettingsModule } from './tax-settings/tax-settings.module';
import { PaymentSettingsModule } from './payment-settings/payment-settings.module';
import { NotificationSettingsModule } from './notification-settings/notification-settings.module';
import { AuditLogsModule } from './audit-logs/audit-logs.module';

@Module({
  imports: [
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
    ShiftsModule,
    ClientDashboardModule,
    ClientsModule,
    EnquiriesModule,
    FollowUpsModule,
    MilestonesModule,
    TasksModule,
    ProjectDashboardModule,
    ProjectsModule,
    CompanyProfileModule,
    RbacModule,
    UsersModule,
    BranchesModule,
    TaxSettingsModule,
    PaymentSettingsModule,
    NotificationSettingsModule,
    AuditLogsModule,
  ],
})
export class AppModule { }
