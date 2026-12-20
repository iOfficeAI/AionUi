import { ipcBridge } from '@/common';
import { loadAllConversationMessagesPaged } from '@/renderer/utils/chat/messagePagination';
import { removeStack } from '@/renderer/utils/common';
import { useEffect, useState } from 'react';
import {
  emptyMemberActivity,
  endMemberTurn,
  foldMemberActivity,
  messageToActivitySource,
  type ActivitySource,
  type MemberActivity,
} from './memberActivity';

/** Streams send many frames a second; the counters do not need that. */
const PUBLISH_DELAY_MS = 1000;
const TERMINAL_FRAME_TYPES = new Set(['finish', 'error']);

export type MemberStats = {
  actions: number;
  commands: number;
  filesRead: number;
  workedMs: number;
};

type LiveEvent = { kind: 'frame'; source: ActivitySource } | { kind: 'turn-end' };

const toStats = (activity: MemberActivity): MemberStats => ({
  actions: activity.actionIds.size,
  commands: activity.commandIds.size,
  filesRead: activity.files.size,
  workedMs: activity.workedMs,
});

const applyLive = (activity: MemberActivity, event: LiveEvent) => {
  if (event.kind === 'turn-end') endMemberTurn(activity);
  else foldMemberActivity(activity, event.source);
};

/**
 * What each member has done so far, by conversation id: read once from the
 * stored messages, then kept current from the stream.
 */
export function useTeamMemberStats(conversation_ids: string[]): Record<string, MemberStats | undefined> {
  const [stats, setStats] = useState<Record<string, MemberStats | undefined>>({});

  useEffect(() => {
    if (conversation_ids.length === 0) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loaded = new Map<string, MemberActivity>();
    // Frames received while a conversation's history is still loading.
    const queued = new Map<string, LiveEvent[]>(conversation_ids.map((id): [string, LiveEvent[]] => [id, []]));
    const latestLoad = new Map<string, number>();

    const publish = () => {
      timer = undefined;
      setStats(Object.fromEntries([...loaded].map(([id, activity]) => [id, toStats(activity)])));
    };
    const schedulePublish = () => {
      timer ??= setTimeout(publish, PUBLISH_DELAY_MS);
    };

    const load = async (conversation_id: string) => {
      const loadId = (latestLoad.get(conversation_id) ?? 0) + 1;
      latestLoad.set(conversation_id, loadId);
      if (!queued.has(conversation_id)) queued.set(conversation_id, []);
      const activity = emptyMemberActivity();
      try {
        const messages = await loadAllConversationMessagesPaged(conversation_id, { contentMode: 'compact' });
        for (const message of messages) {
          const source = messageToActivitySource(message);
          if (source) foldMemberActivity(activity, source);
        }
      } catch (error) {
        // Without the history the totals would be wrong: show none, or keep the previous ones.
        console.warn('[team-member-stats] failed to load messages', { conversation_id, error });
        if (disposed || latestLoad.get(conversation_id) !== loadId) return;
        const previous = loaded.get(conversation_id);
        if (previous) for (const event of queued.get(conversation_id) ?? []) applyLive(previous, event);
        queued.delete(conversation_id);
        return;
      }
      if (disposed || latestLoad.get(conversation_id) !== loadId) return;
      for (const event of queued.get(conversation_id) ?? []) applyLive(activity, event);
      queued.delete(conversation_id);
      loaded.set(conversation_id, activity);
      publish();
    };

    const onLiveEvent = (conversation_id: string, event: LiveEvent) => {
      const queue = queued.get(conversation_id);
      if (queue) {
        queue.push(event);
        return;
      }
      const activity = loaded.get(conversation_id);
      if (!activity) return;
      applyLive(activity, event);
      schedulePublish();
    };

    const watched = new Set(conversation_ids);
    const unsubscribe = removeStack(
      ipcBridge.conversation.responseStream.on((message) => {
        if (!watched.has(message.conversation_id)) return;
        if (TERMINAL_FRAME_TYPES.has(message.type)) {
          onLiveEvent(message.conversation_id, { kind: 'turn-end' });
          return;
        }
        onLiveEvent(message.conversation_id, {
          kind: 'frame',
          source: {
            type: message.type,
            content: message.data,
            at: Date.now(),
            incoming: message.position === 'right',
          },
        });
      }),
      // Frames sent while disconnected are lost: read the history again.
      ipcBridge.realtime.reconnected.on(() => {
        for (const id of conversation_ids) void load(id);
      })
    );
    for (const id of conversation_ids) void load(id);

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [conversation_ids.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  return stats;
}
