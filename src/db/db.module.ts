import { Global, Module, OnModuleDestroy, Inject } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

export const DB = Symbol("RELAY_DB");
export const PG_CLIENT = Symbol("RELAY_PG_CLIENT");

export type Database = ReturnType<typeof drizzle<typeof schema>>;

// Exposes DB (drizzle, typed against schema) and PG_CLIENT (raw postgres.js).
@Global()
@Module({
  providers: [
    {
      provide: PG_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = config.get<string>("databaseUrl")!;
        return postgres(url, { max: 10 });
      },
    },
    {
      provide: DB,
      inject: [PG_CLIENT],
      useFactory: (client: ReturnType<typeof postgres>) =>
        drizzle(client, { schema, casing: "snake_case" }),
    },
  ],
  exports: [DB, PG_CLIENT],
})
export class DbModule implements OnModuleDestroy {
  constructor(
    @Inject(PG_CLIENT) private readonly client: ReturnType<typeof postgres>,
  ) {}

  async onModuleDestroy() {
    await this.client.end({ timeout: 5 });
  }
}
