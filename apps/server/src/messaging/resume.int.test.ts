import { until } from "@meshterm/fake-node";
import { fixtures } from "@meshterm/shared";
import { afterEach, expect, it } from "vitest";
import { getMessage, insertMessage } from "../db/repositories.js";
import { openTestDatabase } from "../db/test-db.js";
import { startTestApp, type TestApp } from "../test-app.js";

let t: TestApp;
afterEach(async () => {
  await t.close();
});

it("a message the last run left waiting for its ACK fails instead of staying sent", async () => {
  const database = openTestDatabase();
  const waiting = { ...fixtures.outboundMessage, status: "sent" as const, relayed: false };
  insertMessage(database.db, { ...waiting, rxTime: Date.now() - 3600_000 });
  t = await startTestApp({ deps: { database }, waitConnected: false });
  await until(() => getMessage(t.app.meshterm.db, waiting.id)?.status === "failed", 3_000);
  // Failed, not sent again.
  expect(t.node.inbound.some((e) => e.message.payloadVariant.case === "packet")).toBe(false);
});
