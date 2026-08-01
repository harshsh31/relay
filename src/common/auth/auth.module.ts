import { Module } from "@nestjs/common";
import { ApiKeyGuard } from "./api-key.guard";

// Guard is applied per-controller (not globally) so /health and /metrics stay open.
@Module({
  providers: [ApiKeyGuard],
  exports: [ApiKeyGuard],
})
export class AuthModule {}
