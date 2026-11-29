// Runs once before the end-to-end tests: creates the e2e database if it is
// missing, applies the migrations and seeds the Demo NGO (with its demo users).
import { execSync } from "node:child_process";
import { Client } from "pg";
import { E2E_DATABASE_URL, e2eDatabaseName } from "./database";

async function createDatabaseIfMissing() {
  const name = e2eDatabaseName();
  const server = new URL(E2E_DATABASE_URL);
  server.pathname = "/postgres";
  const client = new Client({ connectionString: server.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (!rowCount) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}

export default async function globalSetup() {
  await createDatabaseIfMissing();
  const env = { ...process.env, DATABASE_URL: E2E_DATABASE_URL };
  execSync("npx prisma migrate deploy", { stdio: "inherit", env });
  execSync("npx prisma db seed", { stdio: "inherit", env });
}
