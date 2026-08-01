import { Controller, Post, Body, HttpCode, UseGuards } from "@nestjs/common";
import { ApiTags, ApiBearerAuth } from "@nestjs/swagger";
import { ApiKeyGuard, RequireKind } from "../../common/auth/api-key.guard";
import { CurrentAuth } from "../../common/auth/current-tenant.decorator";
import type { AuthContext } from "../../common/auth/auth.types";
import { EventsService } from "./events.service";
import { PublishEventDto } from "./dto";

@ApiTags("events")
@ApiBearerAuth()
@Controller("events")
@UseGuards(ApiKeyGuard)
@RequireKind("producer")
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Post()
  @HttpCode(202)
  publish(@CurrentAuth() auth: AuthContext, @Body() dto: PublishEventDto) {
    return this.events.publish(auth.tenantId, dto);
  }
}
