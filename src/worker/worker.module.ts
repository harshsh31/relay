import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import configuration from "../config/configuration";
import { loggerConfig } from "../logger.config";
import { DbModule } from "../db/db.module";
import { MetricsModule } from "../common/metrics/metrics.module";
import { DeliveryModule } from "../delivery/delivery.module";
import { WorkerService } from "./worker.service";

// The worker process: no HTTP surface, just the claim/deliver loop.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      cache: true,
    }),
    LoggerModule.forRoot(loggerConfig),
    DbModule,
    MetricsModule,
    DeliveryModule,
  ],
  providers: [WorkerService],
})
export class WorkerModule {}
