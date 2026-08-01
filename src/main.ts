import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { Logger } from "nestjs-pino";
import { ConfigService } from "@nestjs/config";
import { json } from "express";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  app.use(json({ limit: "1mb" }));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle("Relay")
    .setDescription("Reliable webhook delivery service")
    .setVersion("0.1.0")
    .addBearerAuth()
    .build();
  const doc = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("docs", app, doc);

  app.enableShutdownHooks();

  // Render (and most PaaS) inject the port to bind on via $PORT.
  const port =
    Number(process.env.PORT) ||
    app.get(ConfigService).get<number>("apiPort") ||
    3000;
  await app.listen(port, "0.0.0.0");
}

bootstrap();
