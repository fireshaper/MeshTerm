import { eq } from "drizzle-orm";
import type { Db } from "./database.js";
import { connections, settings } from "./schema.js";

export interface EnvNode {
  host: string;
  port: number;
}

export type SeedResult = "created" | "updated" | "unchanged" | "skipped";

export const ENV_CONNECTION_NAME = "Primary node";
/** Setting: the MESHTERM_NODE_HOST/PORT of the last start, as JSON `[host, port]`. */
export const ENV_NODE_SETTING = "connection.env";

/**
 * Keeps one connection row in step with MESHTERM_NODE_HOST/PORT:
 * - no connections at all → insert one, flagged `source = 'env'`;
 * - an env row exists → update its host/port if the environment changed (same id, so history
 *   stays attached). An unchanged environment leaves the row alone: the node may have moved to
 *   a new static IP since (CR-002 §7.1), and that saved address must survive a restart;
 * - only user-added rows exist → leave them alone.
 */
export function seedConnectionFromEnv(db: Db, env: EnvNode, now: number): SeedResult {
  return db.transaction((tx) => {
    const value = JSON.stringify([env.host, env.port]);
    const last = tx.select().from(settings).where(eq(settings.key, ENV_NODE_SETTING)).get()?.value;
    if (last !== value) {
      tx.insert(settings)
        .values({ key: ENV_NODE_SETTING, value, updatedAt: now })
        .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now } })
        .run();
    }
    const envRow = tx.select().from(connections).where(eq(connections.source, "env")).get();
    if (envRow) {
      if (last === value) return "unchanged";
      if (envRow.host === env.host && envRow.port === env.port) return "unchanged";
      tx.update(connections)
        .set({ host: env.host, port: env.port })
        .where(eq(connections.id, envRow.id))
        .run();
      return "updated";
    }
    if (tx.select({ id: connections.id }).from(connections).limit(1).get()) return "skipped";
    tx.insert(connections)
      .values({
        name: ENV_CONNECTION_NAME,
        host: env.host,
        port: env.port,
        transport: "tcp",
        enabled: true,
        source: "env",
        createdAt: now,
      })
      .run();
    return "created";
  });
}
