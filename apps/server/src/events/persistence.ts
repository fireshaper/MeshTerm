import { mentionMatcher, nodeIdFromNum, type MeshNode, type Message } from "@meshterm/shared";
import type { Db } from "../db/database.js";
import {
  findOutboundByPacketId,
  getMyNodeNum,
  getNode,
  markRelayed,
  insertMessage,
  setFirmware,
  setHopLimit,
  setModemPreset,
  setMyNodeNum,
  updateMessageStatus,
  upsertChannel,
  upsertNode,
} from "../db/repositories.js";
import { recordPosition, recordTelemetry, setLastPacketAt, setNodeRssi } from "../db/telemetry.js";
import { silentLogger, type Logger } from "../logger.js";
import type { BacklogTracker } from "../messaging/backlog.js";
import type { Hub, NodeUpdate } from "./events.js";

/**
 * Writes every `radio.*` event to SQLite and then publishes the public event built
 * from what was stored. Duplicates produce no `message.new`. Returns an unsubscribe.
 */
export interface PersistenceOptions {
  /** Classifies the burst after a reconnect (CR-003 §4.3); none: nothing is backlog. */
  backlog?: BacklogTracker;
}

export function attachPersistence(
  hub: Hub,
  db: Db,
  logger: Logger = silentLogger,
  now: () => number = Date.now,
  options: PersistenceOptions = {},
): () => void {
  const offs = [
    hub.subscribe("radio.myInfo", ({ connectionId, myNodeNum }) => {
      setMyNodeNum(db, connectionId, myNodeNum);
    }),

    hub.subscribe("radio.lora", ({ connectionId, modemPreset, hopLimit }) => {
      setModemPreset(db, connectionId, modemPreset);
      setHopLimit(db, connectionId, hopLimit);
    }),

    hub.subscribe("radio.metadata", ({ connectionId, firmware }) => {
      setFirmware(db, connectionId, firmware);
    }),

    hub.subscribe("radio.node", ({ connectionId, update }) => {
      const existing = getNode(db, connectionId, update.num);
      const node = mergeNode(existing, update, connectionId);
      upsertNode(db, node);
      // RSSI follows the same "at least as recent" rule as SNR (see mergeNode).
      if (update.rssi !== undefined && isFresh(existing, update)) {
        setNodeRssi(db, connectionId, update.num, update.rssi);
      }
      hub.publish("node.upsert", { node });
    }),

    hub.subscribe("radio.packet", ({ connectionId, at }) => {
      setLastPacketAt(db, connectionId, at);
    }),

    hub.subscribe("radio.telemetry", ({ report }) => {
      // A repeat (e.g. the handshake re-sending a node's last metrics) isn't news.
      if (recordTelemetry(db, report)) hub.publish("telemetry.new", { telemetry: report });
    }),

    hub.subscribe("radio.position", ({ position }) => {
      if (recordPosition(db, position, now())) hub.publish("position.new", { position });
    }),

    hub.subscribe("radio.channel", ({ channel }) => {
      upsertChannel(db, channel);
      hub.publish("channel.upsert", { channel });
    }),

    hub.subscribe("radio.undecryptable", ({ connectionId, from, to, channel }) => {
      const me = getMyNodeNum(db, connectionId);
      if (me === null || to !== me || from === me) return;
      logger.warn(
        { connectionId, from: nodeIdFromNum(from), channel },
        "a packet addressed to our node couldn't be decrypted: the sender may have an outdated public key for our node, or uses a channel key we don't have",
      );
    }),

    hub.subscribe("radio.text", ({ message: decoded }) => {
      const me = getMyNodeNum(db, decoded.connectionId);
      const message = withNotifyFlags(db, classifyDm(decoded, me), me, options.backlog);
      if (insertMessage(db, message) === "duplicate") {
        logger.debug(
          { connectionId: message.connectionId, from: message.fromNum, packetId: message.packetId },
          "duplicate inbound message dropped",
        );
        return;
      }
      if (message.isBacklog) options.backlog?.record(message);
      hub.publish("message.new", { message });
    }),

    hub.subscribe("radio.routing", ({ connectionId, from, requestId, status, error }) => {
      const message = findOutboundByPacketId(db, connectionId, requestId);
      if (!message) {
        logger.debug({ connectionId, requestId, status }, "routing reply for an unknown packet");
        return;
      }
      // An ACK is final: a late error for the same packet (e.g. a duplicate) doesn't undo it.
      if (message.status === "acked") return;
      // A DM is delivered only when its recipient ACKs it. An ACK from anyone else (our
      // own node hearing it rebroadcast: an implicit ACK) only means the mesh relayed it.
      if (status === "acked" && message.peer !== null && from !== message.peer) {
        if (message.relayed) return;
        markRelayed(db, message.id);
        logger.info({ connectionId, messageId: message.id, from }, "DM relayed, not yet confirmed");
        hub.publish("message.status", {
          connectionId,
          messageId: message.id,
          status: message.status ?? "sent",
          errorReason: null,
          relayed: true,
        });
        return;
      }
      if (message.status === status) return;
      updateMessageStatus(db, message.id, status, error);
      if (error) logger.info({ connectionId, messageId: message.id, error }, "message failed");
      hub.publish("message.status", {
        connectionId,
        messageId: message.id,
        status,
        errorReason: error,
        relayed: message.relayed,
      });
    }),
  ];
  return () => {
    for (const off of offs) off();
  };
}

/**
 * DMs are identified by destination. A text from our own node to someone else was
 * sent by another client on the node: an outgoing DM to `to`, not one from ourselves.
 */
export function classifyDm(message: Message, myNodeNum: number | null): Message {
  if (message.peer === null || myNodeNum === null || message.fromNum !== myNodeNum) return message;
  return { ...message, peer: message.toNum, direction: "out" };
}

/** Whether an update is at least as recent as what is stored, so its signal values apply. */
export function isFresh(existing: MeshNode | null, update: NodeUpdate): boolean {
  const stored = existing?.lastHeard ?? null;
  return update.lastHeard == null || stored === null || update.lastHeard >= stored;
}

/**
 * Applies what one packet or record told us to the stored node. Rules:
 * - absent fields keep their stored value;
 * - `lastHeard` never moves backwards;
 * - `snr`/`hopsAway` only apply if the update is at least as recent as what we have,
 *   so a stale NodeDB entry can't overwrite a fresh packet's signal.
 */
export function mergeNode(
  existing: MeshNode | null,
  update: NodeUpdate,
  connectionId: number,
): MeshNode {
  const base: MeshNode = existing ?? {
    connectionId,
    num: update.num,
    id: nodeIdFromNum(update.num),
    longName: "",
    shortName: "",
    hwModel: null,
    role: null,
    lastHeard: null,
    snr: null,
    hopsAway: null,
    isFavorite: false,
    hasPublicKey: false,
    isIgnored: false,
  };
  // `rssi` isn't part of MeshNode: the caller stores it, under the same freshness rule.
  const { lastHeard, snr, hopsAway, rssi: _rssi, ...rest } = update;
  // exactOptionalPropertyTypes: absent fields are missing keys, never `undefined`.
  const merged: MeshNode = { ...base, ...rest };

  const fresh = isFresh(existing, update);
  if (lastHeard != null && (base.lastHeard === null || lastHeard > base.lastHeard)) {
    merged.lastHeard = lastHeard;
  }
  if (fresh && snr !== undefined) merged.snr = snr;
  if (fresh && hopsAway !== undefined) merged.hopsAway = hopsAway;
  return merged;
}

/**
 * CR-003 flags, set once when a message is stored: a channel message naming our node
 * (its owner's names as they are now), a reply or reaction to one of our messages, and
 * the reconnect backlog.
 */
function withNotifyFlags(
  db: Db,
  message: Message,
  me: number | null,
  backlog: BacklogTracker | undefined,
): Message {
  const own = me === null ? null : getNode(db, message.connectionId, me);
  const mentionsMe =
    message.peer === null && own !== null && !message.emoji
      ? mentionMatcher({ longName: own.longName, shortName: own.shortName })(message.text)
      : false;
  const isReplyToMe =
    message.replyId !== null &&
    findOutboundByPacketId(db, message.connectionId, message.replyId) !== null;
  const isBacklog = backlog?.isBacklog(message.connectionId, message.rxTime) ?? false;
  return { ...message, mentionsMe, isReplyToMe, isBacklog };
}
