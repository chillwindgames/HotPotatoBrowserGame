/** Usage: DATABASE_URL=... npm run db:migrate */
import { clientFor, migrate, requireDatabaseUrl } from "./db.ts";

const client = clientFor(requireDatabaseUrl());
await client.connect();
try {
  const applied = await migrate(client);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
} finally {
  await client.end();
}
