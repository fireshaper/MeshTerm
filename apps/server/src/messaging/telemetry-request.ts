import { Mesh, Portnums, Telemetry, create, toBinary } from "@meshterm/protocol";
import type { RequestKind, TelemetryKind } from "@meshterm/shared";
import type { Clock, Random } from "../clock.js";
import type { NodeConnection } from "../connection/node-connection.js";
import type { Db } from "../db/database.js";
import { getConnection, getHopLimit, getMyNodeNum, getNode } from "../db/repositories.js";
import type { Hub } from "../events/events.js";
import { silentLogger, type Logger } from "../logger.js";
import { HttpError } from "../routes/http-error.js";
import { DEFAULT_HOP_LIMIT } from "./sender.js";

/** At most one request per node in this long (CR-001 §7.5). */
export const REQUEST_INTERVAL_MS = 5 * 60_000;
/** No answer in this long: tell the user it timed out. */
export const RESPONSE_TIMEOUT_MS = 60_000;
/** Nodes further away aren't asked: the request and its answer cost too much airtime. */
export const MAX_HOPS = 3;

const VARIANTS: Record<
  TelemetryKind,
  "deviceMetrics" | "environmentMetrics" | "powerMetrics" | "airQualityMetrics"
> = {
  device: "deviceMetrics",
  environment: "environmentMetrics",
  power: "powerMetrics",
  air_quality: "airQualityMetrics",
};

export interface TelemetryRequesterDeps {
  db: Db;
  hub: Hub;
  connections: ReadonlyMap<number, NodeConnection>;
  clock: Clock;
  random: Random;
  logger?: Logger;
}

/** The packet that asks for `kind`. */
function requestData(
  kind: RequestKind,
  now: number,
): { portnum: Portnums.PortNum; payload: Uint8Array } {
  if (kind === "position") {
    // A position request is itself a position report. An empty one would make the node
    // store 0,0 as our location; firmware takes one with only a time as "time only" and
    // keeps what it had. Our own location isn't sent.
    const position = create(Mesh.PositionSchema, { time: Math.floor(now / 1000) });
    return {
      portnum: Portnums.PortNum.POSITION_APP,
      payload: toBinary(Mesh.PositionSchema, position),
    };
  }
  const telemetry = create(Telemetry.TelemetrySchema, {
    variant: { case: VARIANTS[kind], value: {} } as never,
  });
  return {
    portnum: Portnums.PortNum.TELEMETRY_APP,
    payload: toBinary(Telemetry.TelemetrySchema, telemetry),
  };
}

interface Pending {
  kind: RequestKind;
  sentAt: number;
  cancel: () => void;
}

/**
 * "Request telemetry" (CR-001 C4): asks one node for a report of one kind, or its position. This
 * transmits on the mesh, so it's only ever sent on an admin's request, at most once per
 * node per 5 minutes, and not to nodes more than 3 hops away. The answer arrives as an
 * ordinary telemetry or position packet; `telemetry.request` tells browsers sent / received / timeout.
 */
export class TelemetryRequester {
  /** `connectionId:num` → when it was last asked. */
  private readonly lastAsked = new Map<string, number>();
  private readonly pending = new Map<string, Pending>();
  private readonly offs: (() => void)[];
  private readonly logger: Logger;

  constructor(private readonly deps: TelemetryRequesterDeps) {
    this.logger = deps.logger ?? silentLogger;
    this.offs = [
      deps.hub.subscribe("telemetry.new", ({ telemetry }) => {
        this.answered(telemetry.connectionId, telemetry.nodeNum, telemetry.kind);
      }),
      deps.hub.subscribe("position.new", ({ position }) => {
        this.answered(position.connectionId, position.nodeNum, "position");
      }),
    ];
  }

  private answered(connectionId: number, nodeNum: number, kind: RequestKind): void {
    const key = `${connectionId}:${nodeNum}`;
    const p = this.pending.get(key);
    if (p?.kind !== kind) return;
    p.cancel();
    this.pending.delete(key);
    this.publish(connectionId, nodeNum, kind, "received");
  }

  close(): void {
    for (const off of this.offs) off();
    for (const p of this.pending.values()) p.cancel();
    this.pending.clear();
  }

  /**
   * Throws `HttpError`: 404 unknown connection or node, 409 not connected, 400 our own
   * node or too far, 429 asked less than 5 minutes ago.
   */
  request(
    connectionId: number,
    num: number,
    kind: RequestKind,
  ): { sentAt: number; timeoutMs: number } {
    const { db, connections, clock } = this.deps;
    if (!getConnection(db, connectionId)) {
      throw new HttpError(404, "not_found", `connection ${connectionId} not found`);
    }
    const conn = connections.get(connectionId);
    const me = getMyNodeNum(db, connectionId);
    if (conn?.state !== "connected" || me === null) {
      throw new HttpError(
        409,
        "not_connected",
        `connection ${connectionId} is ${conn?.state ?? "disabled"}`,
      );
    }
    if (num === me) throw new HttpError(400, "invalid", "that's our own node");
    const node = getNode(db, connectionId, num);
    if (!node) throw new HttpError(404, "not_found", "unknown node");
    if (node.hopsAway !== null && node.hopsAway > MAX_HOPS) {
      throw new HttpError(
        400,
        "too_far",
        `the node is ${node.hopsAway} hops away (at most ${MAX_HOPS})`,
      );
    }
    const key = `${connectionId}:${num}`;
    const now = clock.now();
    const last = this.lastAsked.get(key);
    if (last !== undefined && now - last < REQUEST_INTERVAL_MS) {
      const wait = Math.ceil((REQUEST_INTERVAL_MS - (now - last)) / 60_000);
      throw new HttpError(
        429,
        "rate_limited",
        `asked less than 5 minutes ago: try again in ${wait} min`,
      );
    }

    conn.send({
      payloadVariant: {
        case: "packet",
        value: {
          id: Math.floor(this.deps.random() * 0xffff_ffff) + 1,
          to: num,
          // Like a DM: the node's key (PKI) when it has one, else the primary channel.
          channel: 0,
          hopLimit: getHopLimit(db, connectionId) ?? DEFAULT_HOP_LIMIT,
          payloadVariant: {
            case: "decoded",
            value: { ...requestData(kind, now), wantResponse: true },
          },
        },
      },
    });
    this.lastAsked.set(key, now);
    this.pending.get(key)?.cancel();
    const cancel = clock.setTimer(RESPONSE_TIMEOUT_MS, () => {
      if (this.pending.get(key)?.cancel !== cancel) return;
      this.pending.delete(key);
      this.publish(connectionId, num, kind, "timeout");
    });
    this.pending.set(key, { kind, sentAt: now, cancel });
    this.logger.info({ connectionId, num, kind }, "telemetry requested");
    this.publish(connectionId, num, kind, "sent");
    return { sentAt: now, timeoutMs: RESPONSE_TIMEOUT_MS };
  }

  private publish(
    connectionId: number,
    nodeNum: number,
    kind: RequestKind,
    state: "sent" | "received" | "timeout",
  ): void {
    this.deps.hub.publish("telemetry.request", { connectionId, nodeNum, kind, state });
  }
}
