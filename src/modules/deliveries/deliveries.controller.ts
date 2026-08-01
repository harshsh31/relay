import {
  Controller,
  Get,
  Post,
  Param,
  HttpCode,
  UseGuards,
  ParseUUIDPipe,
} from "@nestjs/common";
import { ApiTags, ApiBearerAuth } from "@nestjs/swagger";
import { ApiKeyGuard, RequireKind } from "../../common/auth/api-key.guard";
import { CurrentAuth } from "../../common/auth/current-tenant.decorator";
import type { AuthContext } from "../../common/auth/auth.types";
import { DeliveriesService } from "./deliveries.service";

@ApiTags("deliveries")
@ApiBearerAuth()
@Controller()
@UseGuards(ApiKeyGuard)
@RequireKind("config")
export class DeliveriesController {
  constructor(private readonly deliveries: DeliveriesService) {}

  @Get("events/:eventId/deliveries")
  byEvent(
    @CurrentAuth() auth: AuthContext,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ) {
    return this.deliveries.listByEvent(auth.tenantId, eventId);
  }

  @Get("endpoints/:endpointId/deliveries")
  byEndpoint(
    @CurrentAuth() auth: AuthContext,
    @Param("endpointId", ParseUUIDPipe) endpointId: string,
  ) {
    return this.deliveries.listByEndpoint(auth.tenantId, endpointId);
  }

  @Get("deliveries/:id")
  detail(
    @CurrentAuth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.deliveries.getWithAttempts(auth.tenantId, id);
  }

  @Post("deliveries/:id/replay")
  @HttpCode(200)
  replay(
    @CurrentAuth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.deliveries.replay(auth.tenantId, id);
  }

  @Post("endpoints/:endpointId/replay-dead-lettered")
  @HttpCode(200)
  replayDeadLettered(
    @CurrentAuth() auth: AuthContext,
    @Param("endpointId", ParseUUIDPipe) endpointId: string,
  ) {
    return this.deliveries.replayDeadLettered(auth.tenantId, endpointId);
  }
}
