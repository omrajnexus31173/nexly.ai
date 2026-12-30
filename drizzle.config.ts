import { defineConfig } from "drizzle-kit";

// DATABASE_URL is read from the environment so the same config works against
// local Postgres, Supabase (pooler connection string), or any hosted Postgres.
// Never commit real credentials here.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ||
      "postgresql://postgres:postgres@127.0.0.1:5433/postgres",
  },
});
