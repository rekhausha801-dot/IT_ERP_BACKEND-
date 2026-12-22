import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';

export class CreateClientRequirementDto {
  @IsUUID()
  clientId!: string;

  @IsOptional()
  @IsUUID()
  enquiryId?: string;

  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsString()
  @IsNotEmpty()
  description!: string;

  @IsOptional()
  @IsIn(['Low', 'Medium', 'High', 'Critical'])
  priority?: string;

  @IsOptional()
  @IsIn(['Open', 'In Review', 'Approved', 'Implemented', 'Closed'])
  status?: string;
}

export class UpdateClientRequirementDto extends PartialType(
  CreateClientRequirementDto,
) {}
