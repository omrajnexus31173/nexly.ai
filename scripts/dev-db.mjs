// Dev-only local PostgreSQL served by PGlite (WASM Postgres) over a TCP socket.
// Lets contributors run NEXLY without a system Postgres install:
//   node scripts/dev-db.mjs          (listens on 127.0.0.1:5433)
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres npm run db:push
// Production still uses a real DATABASE_URL (Supabase pooler or any Postgres).
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const host = process.env.NEXLY_DEV_DB_HOST || "127.0.0.1";
const port = Number(process.env.NEXLY_DEV_DB_PORT || 5433);
const dataDir = process.env.NEXLY_DEV_DB_DIR || ".nexly-pgdata";

const db = await PGlite.create(dataDir);
const server = new PGLiteSocketServer({ db, host, port, maxConnections: 100 });
await server.start();
console.log(`[nexly-dev-db] PostgreSQL (PGlite) listening on ${host}:${port} (data: ${dataDir})`);
console.log(`[nexly-dev-db] DATABASE_URL=postgresql://postgres:postgres@${host}:${port}/postgres`);

const shutdown = async () => {
  await server.stop().catch(() => {});
  await db.close().catch(() => {});
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
