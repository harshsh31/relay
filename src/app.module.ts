import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import configuration from "./config/configuration";
import { loggerConfig } from "./logger.config";
import { DbModule } from "./db/db.module";
import { MetricsModule } from "./common/metrics/metrics.module";
import { AuthModule } from "./common/auth/auth.module";
import { DeliveryModule } from "./delivery/delivery.module";
import { HealthModule } from "./modules/health/health.module";
import { EndpointsModule } from "./modules/endpoints/endpoints.module";
import { EventsModule } from "./modules/events/events.module";
import { DeliveriesModule } from "./modules/deliveries/deliveries.module";
import { WorkerService } from "./worker/worker.service";

// The API process: ingestion + tenant config. The worker normally runs as its
// own process; set EMBED_WORKER=true to also run it here, for single-service
// hosting (e.g. Render's free tier).
const embedWorker = process.env.EMBED_WORKER === "true";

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
    AuthModule,
    DeliveryModule,
    HealthModule,
    EndpointsModule,
    EventsModule,
    DeliveriesModule,
  ],
  providers: embedWorker ? [WorkerService] : [],
})
export class AppModule {}
