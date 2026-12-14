import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from './config/configuration';
import { validationSchema } from './config/validation.schema';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { CompanyModule } from './company/company.module';
import { UsersModule } from './users/users.module';
import { RbacModule } from './rbac/rbac.module';
import { BranchesModule } from './branches/branches.module';
import { EmployeesModule } from './employees/employees.module';
import { AttendanceModule } from './attendance/attendance.module';
import { EmployeeSelfServiceModule } from './employee-self-service/employee-self-service.module';
import { SalesModule } from './modules/sales/sales.module';
import { ServiceModule } from './modules/service/service.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema,
    }),
    PrismaModule,
    AuthModule,
    CompanyModule,
    UsersModule,
    RbacModule,
    BranchesModule,
    EmployeesModule,
    AttendanceModule,
    EmployeeSelfServiceModule,
    SalesModule,
    ServiceModule,
  ],
})
export class AppModule {}
