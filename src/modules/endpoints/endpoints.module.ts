import { Module } from "@nestjs/common";
import { AuthModule } from "../../common/auth/auth.module";
import { DeliveryModule } from "../../delivery/delivery.module";
import { EndpointsController } from "./endpoints.controller";
import { EndpointsService } from "./endpoints.service";

@Module({
  imports: [AuthModule, DeliveryModule],
  controllers: [EndpointsController],
  providers: [EndpointsService],
})
export class EndpointsModule {}
