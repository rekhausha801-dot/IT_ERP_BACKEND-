import { Module } from '@nestjs/common';
import {
  CommunicationsController,
  FollowUpsController,
} from './follow-ups.controller';
import { FollowUpsService } from './follow-ups.service';

@Module({
  controllers: [FollowUpsController, CommunicationsController],
  providers: [FollowUpsService],
  exports: [FollowUpsService],
})
export class FollowUpsModule {}
