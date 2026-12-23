import {
  type Admin,
  Channel as ChannelPb,
  Config,
  fromBinary,
  Mesh,
  Portnums,
  Telemetry,
  type FromRadio,
} from "@meshterm/protocol";
import {
  BROADCAST_NUM,
  pskKind,
  type Channel,
  type DeviceMetrics,
  type EnvironmentMetrics,
  type NodePosition,
  type TelemetryMetrics,
  type TelemetryReport,
} from "@meshterm/shared";
import type { NodeUpdate, RadioEvent } from "./events.js";

export interface DecodeContext {
  connectionId: number;
  /** Epoch ms; used when a packet has no `rx_time`. */
  now: number;
  /** Id for a new message row (a UUID in production). */
  newId: () => string;
}

export type DecodeResult =
  { events: RadioEvent[]; ignored: null } | { events: []; ignored: string };

const MAX_CHANNEL_INDEX = 7;
/**
 * A time further ahead than this comes from a node with a wrong clock. Stored as is, it
 * would stay "the latest" and hide every later report until that time comes.
 */
export const MAX_CLOCK_AHEAD_MS = 24 * 3600_000;

/** Whole seconds → epoch ms; `fallback` when unset (0) or impossibly far ahead of `now`. */
const epochMs = (seconds: number, now: number, fallback: number): number => {
  const ms = seconds * 1000;
  return ms > 0 && ms <= now + MAX_CLOCK_AHEAD_MS ? ms : fallback;
};

const decoded = (events: RadioEvent[]): DecodeResult => ({ events, ignored: null });
const ignore = (why: string): DecodeResult => ({ events: [], ignored: why });

/**
 * Turns one `FromRadio` into zero or more radio events. Pure apart from `ctx`.
 * `ignored` says why nothing came out, so the caller can log it at debug level.
 */
export function decodeFromRadio(message: FromRadio, ctx: DecodeContext): DecodeResult {
  const v = message.payloadVariant;
  switch (v.case) {
    case "myInfo":
      return decoded([
        {
          type: "radio.myInfo",
          payload: { connectionId: ctx.connectionId, myNodeNum: v.value.myNodeNum },
        },
      ]);
    case "nodeInfo":
      return decoded(nodeInfoEvents(v.value, ctx));
    case "channel":
      return decoded([
        { type: "radio.channel", payload: { channel: toChannel(v.value, ctx.connectionId) } },
      ]);
    case "packet":
      return decodePacket(v.value, ctx);
    case "metadata":
      return decoded([
        {
          type: "radio.metadata",
          payload: { connectionId: ctx.connectionId, firmware: v.value.firmwareVersion || null },
        },
      ]);
    case "config": {
      const c = v.value.payloadVariant;
      if (c.case !== "lora") return ignore(`config ${c.case ?? "empty"}`);
      return decoded([loraEvent(c.value, ctx.connectionId)]);
    }
    default:
      return ignore(`FromRadio ${v.case ?? "empty"}`);
  }
}

function decodePacket(packet: Mesh.MeshPacket, ctx: DecodeContext): DecodeResult {
  if (packet.payloadVariant.case !== "decoded") {
    // The node couldn't decrypt it either (no matching channel key, or a PKI DM made
    // with an outdated key). Worth reporting when it was addressed to us.
    return decoded([
      {
        type: "radio.undecryptable",
        payload: {
          connectionId: ctx.connectionId,
          from: packet.from,
          to: packet.to,
          channel: packet.channel,
        },
      },
    ]);
  }
  const data = packet.payloadVariant.value;
  switch (data.portnum) {
    case Portnums.PortNum.TEXT_MESSAGE_APP: {
      const isBroadcast = packet.to === BROADCAST_NUM;
      return decoded([
        {
          type: "radio.text",
          payload: {
            message: {
              id: ctx.newId(),
              connectionId: ctx.connectionId,
              packetId: packet.id,
              fromNum: packet.from,
              toNum: packet.to,
              // Persistence re-classifies against our node number (see classifyDm).
              peer: isBroadcast ? null : packet.from,
              // PKI DMs aren't decrypted with a channel key; the field may hold anything.
              channelIndex: packet.channel <= MAX_CHANNEL_INDEX ? packet.channel : 0,
              text: new TextDecoder().decode(data.payload),
              rxTime: packetTime(packet, ctx.now),
              direction: "in",
              status: null,
              ...signal(packet),
              pkiEncrypted: packet.pkiEncrypted,
              viaMqtt: packet.viaMqtt,
              replyId: data.replyId === 0 ? null : data.replyId,
              emoji: data.emoji !== 0,
              hopStart: packet.hopStart === 0 ? null : packet.hopStart,
              hopLimit: packet.hopStart === 0 ? null : packet.hopLimit,
              errorReason: null,
              relayed: false,
            },
          },
        },
      ]);
    }
    case Portnums.PortNum.NODEINFO_APP: {
      const user = fromBinary(Mesh.UserSchema, data.payload);
      return decoded([
        {
          type: "radio.node",
          payload: {
            connectionId: ctx.connectionId,
            update: { num: packet.from, ...userFields(user) },
          },
        },
      ]);
    }
    case Portnums.PortNum.TELEMETRY_APP: {
      const telemetry = fromBinary(Telemetry.TelemetrySchema, data.payload);
      const base = {
        connectionId: ctx.connectionId,
        nodeNum: packet.from,
        time: epochMs(telemetry.time, ctx.now, packetTime(packet, ctx.now)),
      };
      const t = telemetry.variant;
      const report = (r: TelemetryReport): DecodeResult =>
        decoded([{ type: "radio.telemetry", payload: { report: r } }]);
      switch (t.case) {
        case "deviceMetrics":
          return report({
            ...base,
            kind: "device",
            device: deviceMetrics(t.value),
            metrics: numericFields(t.value),
          });
        case "environmentMetrics":
          return report({
            ...base,
            kind: "environment",
            environment: environmentMetrics(t.value),
            metrics: numericFields(t.value),
          });
        case "powerMetrics":
          return report({ ...base, kind: "power", metrics: numericFields(t.value) });
        case "airQualityMetrics":
          return report({ ...base, kind: "air_quality", metrics: numericFields(t.value) });
        default:
          return ignore(`telemetry ${t.case ?? "empty"}`);
      }
    }
    case Portnums.PortNum.POSITION_APP: {
      const position = toPosition(
        fromBinary(Mesh.PositionSchema, data.payload),
        ctx.connectionId,
        packet.from,
        packetTime(packet, ctx.now),
        ctx.now,
      );
      if (!position) return ignore("position without a fix");
      return decoded([{ type: "radio.position", payload: { position } }]);
    }
    case Portnums.PortNum.ROUTING_APP: {
      if (data.requestId === 0) return ignore("routing packet without request id");
      const routing = fromBinary(Mesh.RoutingSchema, data.payload);
      if (routing.variant.case !== "errorReason")
        return ignore(`routing ${routing.variant.case ?? "empty"}`);
      const reason = routing.variant.value;
      return decoded([
        {
          type: "radio.routing",
          payload: {
            connectionId: ctx.connectionId,
            from: packet.from,
            requestId: data.requestId,
            status: reason === Mesh.Routing_Error.NONE ? "acked" : "failed",
            error:
              reason === Mesh.Routing_Error.NONE
                ? null
                : (enumName(Mesh.Routing_Error, reason) ?? String(reason)),
          },
        },
      ]);
    }
    case Portnums.PortNum.NEIGHBORINFO_APP: {
      const info = fromBinary(Mesh.NeighborInfoSchema, data.payload);
      return decoded([
        {
          type: "radio.neighbors",
          payload: {
            connectionId: ctx.connectionId,
            reporter: packet.from,
            time: ctx.now,
            neighbors: info.neighbors
              .filter((n) => n.nodeId !== 0 && n.nodeId !== packet.from)
              .map((n) => ({ num: n.nodeId, snr: round(n.snr, 2) })),
          },
        },
      ]);
    }
    default:
      return ignore(`port ${enumName(Portnums.PortNum, data.portnum) ?? String(data.portnum)}`);
  }
}

/** A packet's port name for statistics; `ENCRYPTED` when it couldn't be decoded. */
export function packetPort(packet: Mesh.MeshPacket): string {
  if (packet.payloadVariant.case !== "decoded") return "ENCRYPTED";
  const port = packet.payloadVariant.value.portnum;
  return enumName(Portnums.PortNum, port) ?? `PORT_${port}`;
}

/**
 * Any packet from a node means we just heard it: last heard, and signal/hops when
 * the packet carries them. Separate from {@link decodeFromRadio} so it applies to
 * every packet, including ports and encrypted payloads the decoder ignores.
 */
export function nodeHeard(message: FromRadio, ctx: DecodeContext): RadioEvent | null {
  if (message.payloadVariant.case !== "packet") return null;
  const packet = message.payloadVariant.value;
  if (packet.from === 0) return null;
  const update: NodeUpdate = { num: packet.from, lastHeard: packetTime(packet, ctx.now) };
  const { rxSnr, rxRssi } = signal(packet);
  if (rxSnr !== null) update.snr = rxSnr;
  if (rxRssi !== null) update.rssi = rxRssi;
  const hops = hopsAway(packet);
  if (hops !== null) update.hopsAway = hops;
  update.viaMqtt = packet.viaMqtt;
  return { type: "radio.node", payload: { connectionId: ctx.connectionId, update } };
}

/**
 * What an admin get response says about our node, for changes that take effect without
 * a reboot (and so without a new handshake): channels, LoRa settings and our names.
 */
export function decodeAdminResponse(
  response: Admin.AdminMessage,
  ctx: Pick<DecodeContext, "connectionId"> & { myNodeNum: number },
): RadioEvent[] {
  const { connectionId, myNodeNum } = ctx;
  const v = response.payloadVariant;
  switch (v.case) {
    case "getChannelResponse":
      return [{ type: "radio.channel", payload: { channel: toChannel(v.value, connectionId) } }];
    case "getConfigResponse": {
      const c = v.value.payloadVariant;
      return c.case === "lora" ? [loraEvent(c.value, connectionId)] : [];
    }
    case "getOwnerResponse":
      return [
        {
          type: "radio.node",
          payload: { connectionId, update: { num: myNodeNum, ...userFields(v.value) } },
        },
      ];
    default:
      return [];
  }
}

function loraEvent(lora: Config.Config_LoRaConfig, connectionId: number): RadioEvent {
  return {
    type: "radio.lora",
    payload: {
      connectionId,
      modemPreset: lora.usePreset
        ? enumName(Config.Config_LoRaConfig_ModemPreset, lora.modemPreset)
        : null,
      hopLimit: lora.hopLimit > 0 ? lora.hopLimit : null,
    },
  };
}

/** What `radio.packet` carries besides the port: when and how the packet was heard. */
export function packetSignal(packet: Mesh.MeshPacket, now: number) {
  return {
    rxTime: packetTime(packet, now),
    snr: signal(packet).rxSnr,
    rssi: signal(packet).rxRssi,
    hops: hopsAway(packet),
    viaMqtt: packet.viaMqtt,
  };
}

/**
 * A NodeDB entry (handshake): the node itself, plus its last known position and
 * device metrics when present, so a fresh start has data before any packet arrives.
 */
function nodeInfoEvents(info: Mesh.NodeInfo, ctx: DecodeContext): RadioEvent[] {
  const events: RadioEvent[] = [
    {
      type: "radio.node",
      payload: { connectionId: ctx.connectionId, update: nodeInfoUpdate(info, ctx.now) },
    },
  ];
  const heardAt = epochMs(info.lastHeard, ctx.now, ctx.now);
  const position = info.position
    ? toPosition(info.position, ctx.connectionId, info.num, heardAt, ctx.now)
    : null;
  if (position) events.push({ type: "radio.position", payload: { position } });
  if (info.deviceMetrics) {
    events.push({
      type: "radio.telemetry",
      payload: {
        report: {
          connectionId: ctx.connectionId,
          nodeNum: info.num,
          time: heardAt,
          kind: "device",
          device: deviceMetrics(info.deviceMetrics),
        },
      },
    });
  }
  return events;
}

/** Null when the position has no fix (missing or 0,0 coordinates) or isn't on Earth. */
function toPosition(
  p: Mesh.Position,
  connectionId: number,
  nodeNum: number,
  fallbackTime: number,
  now: number,
): NodePosition | null {
  const { latitudeI, longitudeI } = p;
  if (latitudeI === undefined || longitudeI === undefined) return null;
  if (latitudeI === 0 && longitudeI === 0) return null;
  if (Math.abs(latitudeI) > 90e7 || Math.abs(longitudeI) > 180e7) return null;
  return {
    connectionId,
    nodeNum,
    // Divide (not multiply by 1e-7) so values like 47.59 come out exact.
    lat: latitudeI / 1e7,
    lon: longitudeI / 1e7,
    altitude: p.altitude ?? null,
    // 0 means "not set" (full precision); 32 is full precision.
    precisionBits: p.precisionBits > 0 ? p.precisionBits : null,
    time: epochMs(p.time, now, fallbackTime),
  };
}

/** Protobuf floats are float32; keep sensible decimals. */
const round = (x: number | undefined, places: number): number | null =>
  x === undefined ? null : Math.round(x * 10 ** places) / 10 ** places;

/** `channelUtilization` → `channel_utilization`, `pm25Standard` → `pm25_standard`. */
export function snakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

/**
 * Every set, finite numeric field of a telemetry message, by snake_case protobuf name,
 * so fields added by newer firmware are stored without code changes.
 */
export function numericFields(m: object): TelemetryMetrics {
  const out: TelemetryMetrics = {};
  for (const [key, value] of Object.entries(m)) {
    if (key.startsWith("$") || typeof value !== "number" || !Number.isFinite(value)) continue;
    out[snakeCase(key)] = Math.round(value * 1e4) / 1e4;
  }
  return out;
}

function deviceMetrics(m: Telemetry.DeviceMetrics): DeviceMetrics {
  return {
    batteryLevel: m.batteryLevel ?? null,
    voltage: round(m.voltage, 3),
    channelUtil: round(m.channelUtilization, 2),
    airUtilTx: round(m.airUtilTx, 2),
    uptimeSeconds: m.uptimeSeconds ?? null,
  };
}

function environmentMetrics(m: Telemetry.EnvironmentMetrics): EnvironmentMetrics {
  return {
    temperature: round(m.temperature, 2),
    humidity: round(m.relativeHumidity, 2),
    pressure: round(m.barometricPressure, 2),
  };
}

function nodeInfoUpdate(info: Mesh.NodeInfo, now: number): NodeUpdate {
  const update: NodeUpdate = {
    num: info.num,
    lastHeard: epochMs(info.lastHeard, now, 0) || null,
    isFavorite: info.isFavorite,
    isIgnored: info.isIgnored,
  };
  if (info.user) Object.assign(update, userFields(info.user));
  // NodeInfo.snr is 0 when unknown; only trust it alongside a last-heard time.
  if (info.lastHeard > 0) update.snr = info.snr;
  update.hopsAway = info.hopsAway ?? null;
  return update;
}

function userFields(user: Mesh.User): Omit<NodeUpdate, "num"> {
  return {
    longName: user.longName,
    shortName: user.shortName,
    hwModel: enumName(Mesh.HardwareModel, user.hwModel),
    role: enumName(Config.Config_DeviceConfig_Role, user.role),
    hasPublicKey: user.publicKey.length === 32,
    publicKey: user.publicKey.length === 32 ? Buffer.from(user.publicKey).toString("hex") : null,
  };
}

function toChannel(channel: ChannelPb.Channel, connectionId: number): Channel {
  // The PSK in channel.settings is deliberately dropped here.
  return {
    connectionId,
    index: channel.index,
    name: channel.settings?.name ?? "",
    role: (enumName(ChannelPb.Channel_Role, channel.role) ?? "DISABLED") as Channel["role"],
    encryption: pskKind(channel.settings?.psk),
  };
}

/** `rx_time` is whole seconds and 0 when unset (or our node's clock is wrong). */
function packetTime(packet: Mesh.MeshPacket, now: number): number {
  return epochMs(packet.rxTime ?? 0, now, now);
}

/** Both are 0 on packets that never crossed the air (e.g. from the node itself). */
function signal(packet: Mesh.MeshPacket): { rxSnr: number | null; rxRssi: number | null } {
  const rxRssi = packet.rxRssi ?? 0;
  if (packet.rxSnr === 0 && rxRssi === 0) return { rxSnr: null, rxRssi: null };
  return { rxSnr: packet.rxSnr, rxRssi: rxRssi === 0 ? null : rxRssi };
}

function hopsAway(packet: Mesh.MeshPacket): number | null {
  if (packet.hopStart === 0 || packet.hopLimit > packet.hopStart) return null;
  return packet.hopStart - packet.hopLimit;
}

/** Name of an enum value, or null for a value this protobufs version doesn't know (newer firmware). */
function enumName(enumObject: object, value: number): string | null {
  const name: unknown = (enumObject as Record<number, unknown>)[value];
  return typeof name === "string" ? name : null;
}
