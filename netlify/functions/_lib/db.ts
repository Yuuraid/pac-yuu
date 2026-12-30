import { createClient, type Client } from "@libsql/client";

let cachedClient: Client | null = null;
let initializedPromise: Promise<void> | null = null;

function createDbClient(overrideUrl?: string): Client {
  const url = overrideUrl ?? process.env.TURSO_DATABASE_URL ?? "file:local.db";
  const authToken = overrideUrl ? undefined : process.env.TURSO_AUTH_TOKEN;
  return createClient({
    url,
    authToken: authToken || undefined,
  });
}

async function initSchema(client: Client): Promise<void> {
  await client.batch(
    [
      `CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL,
        username_norm TEXT NOT NULL,
        owner_hash TEXT,
        score INTEGER NOT NULL,
        level INTEGER NOT NULL,
        total_ticks INTEGER NOT NULL,
        ghosts_eaten INTEGER NOT NULL,
        fruits_eaten INTEGER NOT NULL,
        seed INTEGER NOT NULL,
        inputs_json TEXT NOT NULL,
        ip_hash TEXT NOT NULL,
        elapsed_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_runs_score ON runs(score DESC, created_at ASC)`,
      `CREATE TABLE IF NOT EXISTS leaderboard (
        username_norm TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        public_tag TEXT,
        owner_hash TEXT,
        score INTEGER NOT NULL,
        level INTEGER NOT NULL,
        run_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_leaderboard_rank ON leaderboard(score DESC, updated_at ASC)`,
      `CREATE TABLE IF NOT EXISTS rate_limits (
        key TEXT NOT NULL,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL,
        PRIMARY KEY (key, window_start)
      )`,
    ],
    "write"
  );

  // Migrate pre-ownership tables in place
  const runCols = await client.execute("PRAGMA table_info(runs)");
  if (!runCols.rows.some((r) => String(r.name) === "owner_hash")) {
    await client.execute("ALTER TABLE runs ADD COLUMN owner_hash TEXT");
  }
  const lbCols = await client.execute("PRAGMA table_info(leaderboard)");
  const lbColNames = new Set(lbCols.rows.map((r) => String(r.name)));
  if (!lbColNames.has("public_tag")) {
    await client.execute("ALTER TABLE leaderboard ADD COLUMN public_tag TEXT");
  }
  if (!lbColNames.has("owner_hash")) {
    await client.execute("ALTER TABLE leaderboard ADD COLUMN owner_hash TEXT");
  }
  await client.execute(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_leaderboard_owner ON leaderboard(owner_hash)"
  );
}

export async function getDb(): Promise<Client> {
  if (!cachedClient) {
    cachedClient = createDbClient();
  }
  if (!initializedPromise) {
    initializedPromise = initSchema(cachedClient).catch((err) => {
      initializedPromise = null;
      throw err;
    });
  }
  await initializedPromise;
  return cachedClient;
}

/** Test-only helper to point the DB singleton at an isolated SQLite file or memory URL. */
export function setDbForTests(url: string): void {
  if (cachedClient) {
    cachedClient.close();
  }
  cachedClient = createDbClient(url);
  initializedPromise = null;
}
