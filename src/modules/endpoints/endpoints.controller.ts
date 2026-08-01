import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  HttpCode,
  UseGuards,
  ParseUUIDPipe,
} from "@nestjs/common";
import { ApiTags, ApiBearerAuth } from "@nestjs/swagger";
import { ApiKeyGuard, RequireKind } from "../../common/auth/api-key.guard";
import { CurrentAuth } from "../../common/auth/current-tenant.decorator";
import type { AuthContext } from "../../common/auth/auth.types";
import { EndpointsService } from "./endpoints.service";
import { CreateEndpointDto, UpdateEndpointDto } from "./dto";

@ApiTags("endpoints")
@ApiBearerAuth()
@Controller("endpoints")
@UseGuards(ApiKeyGuard)
@RequireKind("config")
export class EndpointsController {
  constructor(private readonly endpoints: EndpointsService) {}

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateEndpointDto) {
    return this.endpoints.create(auth.tenantId, dto);
  }

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return this.endpoints.list(auth.tenantId);
  }

  @Get(":id")
  get(
    @CurrentAuth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.endpoints.get(auth.tenantId, id);
  }

  @Patch(":id")
  update(
    @CurrentAuth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateEndpointDto,
  ) {
    return this.endpoints.update(auth.tenantId, id, dto);
  }

  @Post(":id/disable")
  @HttpCode(200)
  disable(
    @CurrentAuth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.endpoints.setStatus(auth.tenantId, id, "disabled");
  }

  @Post(":id/enable")
  @HttpCode(200)
  enable(
    @CurrentAuth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.endpoints.setStatus(auth.tenantId, id, "enabled");
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(
    @CurrentAuth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.endpoints.remove(auth.tenantId, id);
  }
}
