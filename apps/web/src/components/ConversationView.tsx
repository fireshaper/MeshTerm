import type { Conversation } from "../data/keys.js";
import { useLiveStore } from "../data/store.js";
import { Composer, type Destination } from "./Composer.js";
import { MessageList } from "./MessageList.js";

/** A channel or DM conversation: its message list and composer. */
export function ConversationView({
  conversation,
  destination,
}: {
  conversation: Conversation;
  destination?: Destination | undefined;
}) {
  const connectionId = useLiveStore((s) => s.connectionId);
  if (connectionId === null) {
    return <p data-mt="conversation-waiting">Connecting…</p>;
  }
  const channel = "channel" in conversation;
  // Keyed, so nothing carries over to the next conversation: a draft must never go to
  // someone else, and the list starts at the bottom again.
  const key = `${connectionId}:${channel ? `ch${conversation.channel}` : conversation.peer}`;
  return (
    <div key={key} data-mt="conversation" data-mt-variant={channel ? "channel" : "dm"}>
      <MessageList connectionId={connectionId} conversation={conversation} />
      <Composer connectionId={connectionId} conversation={conversation} destination={destination} />
    </div>
  );
}
