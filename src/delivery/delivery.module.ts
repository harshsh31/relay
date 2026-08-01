import { Module } from "@nestjs/common";
import { SsrfGuard } from "./ssrf/ssrf-guard";
import { DeliveryClient } from "./http/delivery-client";
import { DeliveryProcessor } from "./delivery-processor.service";

@Module({
  providers: [SsrfGuard, DeliveryClient, DeliveryProcessor],
  exports: [SsrfGuard, DeliveryClient, DeliveryProcessor],
})
export class DeliveryModule {}
