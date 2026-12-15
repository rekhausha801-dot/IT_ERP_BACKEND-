import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { CreateEventDto, QueryEventDto, UpdateEventDto } from './dto/event.dto';
import { EventsService } from './events.service';

@ApiTags('Events')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEventDto,
  ) {
    return this.eventsService.create(user, dto);
  }

  @Get()
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryEventDto,
  ) {
    return this.eventsService.findAll(user, query);
  }

  @Get('form-options')
  getFormOptions(@CurrentUser('companyId') companyId: string) {
    return this.eventsService.getFormOptions(companyId);
  }

  @Get('my-events')
  getMyEvents(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getMyEvents(user);
  }

  @Get('today')
  getToday(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getTodayEvents(user);
  }

  @Get('upcoming')
  getUpcoming(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getUpcomingEvents(user);
  }

  @Get('overview/stats')
  getOverviewStats(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getOverviewStats(user);
  }

  @Get('overview/today')
  getTodayEvents(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getTodayEvents(user);
  }

  @Get('overview/upcoming')
  getUpcomingEvents(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getUpcomingEvents(user);
  }

  @Get('overview/reminders')
  getImportantReminders(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getImportantReminders(user);
  }

  @Get('overview/activity')
  getRecentActivity(@CurrentUser() user: AuthenticatedUser) {
    return this.eventsService.getRecentActivity(user);
  }

  @Get(':id/participants')
  getParticipants(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.eventsService.getEventParticipants(user, id);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.eventsService.findOne(user, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEventDto,
  ) {
    return this.eventsService.update(user, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.eventsService.remove(user, id);
  }
}
