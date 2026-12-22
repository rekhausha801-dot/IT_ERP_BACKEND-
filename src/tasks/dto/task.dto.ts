import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateTaskDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  projectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  milestoneId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assignedEmployeeId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ default: 'To Do' })
  @IsOptional()
  @IsIn(['To Do', 'In Progress', 'Review', 'Done'])
  status?: string;

  @ApiPropertyOptional({ default: 'Medium' })
  @IsOptional()
  @IsIn(['Low', 'Medium', 'High', 'Urgent'])
  priority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsString()
  module?: string;

  @IsOptional()
  @IsString()
  taskType?: string;

  @IsOptional()
  estimatedHours?: number;

  @IsOptional()
  @IsString()
  remarks?: string;
}

export class UpdateTaskDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  milestoneId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assignedEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['To Do', 'In Progress', 'Review', 'Done'])
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['Low', 'Medium', 'High', 'Urgent'])
  priority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsString()
  module?: string;

  @IsOptional()
  @IsString()
  taskType?: string;

  @IsOptional()
  estimatedHours?: number;

  @IsOptional()
  @IsString()
  remarks?: string;
}

export class UpdateMyTaskStatusDto {
  @ApiProperty({ enum: ['To Do', 'In Progress', 'Review', 'Done'] })
  @IsIn(['To Do', 'In Progress', 'Review', 'Done'])
  status!: string;
}
