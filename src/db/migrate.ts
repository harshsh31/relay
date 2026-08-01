import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Standalone migration runner (npm run db:migrate / the compose migrate service).
async function main() {
  const url =
    process.env.DATABASE_URL ?? "postgres://relay:relay@localhost:5432/relay";
  const client = postgres(url, { max: 1 });
  const db = drizzle(client);
  // eslint-disable-next-line no-console
  console.log("[migrate] applying migrations from ./migrations ...");
  await migrate(db, { migrationsFolder: "./migrations" });
  // eslint-disable-next-line no-console
  console.log("[migrate] done.");
  await client.end();
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[migrate] failed:", err);
  process.exit(1);
});
