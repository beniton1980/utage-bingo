import { Pool } from "pg";
import { attachDatabasePool } from "@vercel/functions";

let pool: Pool | undefined;

/** Runtime uses Neon's pooled URL; schema migrations use a direct connection. */
export function getDb(): Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured");
  pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  pool.on("error", error => console.error("Postgres idle connection failed", error.name));
  if (process.env.VERCEL) attachDatabasePool(pool);
  return pool;
}
