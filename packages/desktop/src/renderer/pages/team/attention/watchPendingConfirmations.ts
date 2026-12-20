import { ipcBridge } from '@/common';
import { removeStack } from '@/renderer/utils/common';

/** Stream frames that pause a turn until the user answers. */
const WAITING_FRAME_TYPES = new Set(['permission', 'acp_permission', 'ask']);
/** Stream frames that end a turn: whatever was pending is gone. */
const TERMINAL_FRAME_TYPES = new Set(['finish', 'error']);

type PendingConfirmationWatcher = {
  /** Read a conversation's pending confirmations from the backend. */
  refresh: (conversation_id: string) => void;
  stop: () => void;
};

/**
 * Report how many confirmations each conversation is waiting on.
 *
 * The backend emits no "confirmation added" event: a new request only shows up
 * as a frame on `message.stream`. Every event that can change the count
 * therefore re-reads `confirmation.list`, the source of truth, instead of
 * adding or subtracting on this side.
 */
export function watchPendingConfirmations(
  conversation_ids: string[],
  onCount: (conversation_id: string, count: number) => void
): PendingConfirmationWatcher {
  const watched = new Set(conversation_ids);
  // Only the newest read of a conversation may report.
  const latestRead = new Map<string, number>();
  let stopped = false;

  const read = async (conversation_id: string, minimum: number, removedId?: string) => {
    const readId = (latestRead.get(conversation_id) ?? 0) + 1;
    latestRead.set(conversation_id, readId);
    let count = minimum;
    try {
      const pending = await ipcBridge.conversation.confirmation.list.invoke({ conversation_id });
      count = Math.max(minimum, (pending ?? []).filter((item) => item.id !== removedId).length);
    } catch (error) {
      console.warn('[team-pending-confirmations] failed to read pending confirmations', { conversation_id, error });
    }
    if (!stopped && latestRead.get(conversation_id) === readId) onCount(conversation_id, count);
  };

  const stop = removeStack(
    ipcBridge.conversation.responseStream.on((message) => {
      if (!watched.has(message.conversation_id)) return;
      // A waiting frame proves at least one request, even if the read fails.
      if (WAITING_FRAME_TYPES.has(message.type)) void read(message.conversation_id, 1);
      else if (TERMINAL_FRAME_TYPES.has(message.type)) void read(message.conversation_id, 0);
    }),
    ipcBridge.conversation.confirmation.remove.on((event) => {
      if (watched.has(event.conversation_id)) void read(event.conversation_id, 0, event.id);
    })
  );

  return {
    refresh: (conversation_id) => void read(conversation_id, 0),
    stop: () => {
      stopped = true;
      stop();
    },
  };
}
