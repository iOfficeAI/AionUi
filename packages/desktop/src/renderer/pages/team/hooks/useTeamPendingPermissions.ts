import { useCallback, useEffect, useState } from 'react';
import { watchPendingConfirmations } from '../attention/watchPendingConfirmations';

const STORAGE_KEY_PREFIX = 'team-pending-permissions-';

/**
 * Track pending permission confirmation counts per conversation (agent slot).
 *
 * - Loads initial counts from localStorage for instant render
 * - Re-reads the backend whenever a live event can have changed a count
 * - Persists counts back to localStorage after each change
 */
export function useTeamPendingPermissions(team_id: string, conversation_ids: string[]) {
  const storageKey = `${STORAGE_KEY_PREFIX}${team_id}`;

  const readFromStorage = (): Record<string, number> => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  };

  const [pendingCounts, setPendingCounts] = useState<Record<string, number>>(() => readFromStorage());

  // Write to localStorage whenever counts change
  useEffect(() => {
    try {
      // Only persist entries for current conversations; prune stale ones
      const pruned: Record<string, number> = {};
      for (const cid of conversation_ids) {
        const count = pendingCounts[cid];
        if (count !== undefined && count > 0) {
          pruned[cid] = count;
        }
      }
      localStorage.setItem(storageKey, JSON.stringify(pruned));
    } catch {
      // Storage quota exceeded — silent ignore
    }
  }, [storageKey, pendingCounts, conversation_ids]);

  // Initial load from backend + live updates
  useEffect(() => {
    if (conversation_ids.length === 0) return;
    const watcher = watchPendingConfirmations(conversation_ids, (conversation_id, count) => {
      setPendingCounts((prev) => (prev[conversation_id] === count ? prev : { ...prev, [conversation_id]: count }));
    });
    for (const conversation_id of conversation_ids) watcher.refresh(conversation_id);
    return watcher.stop;
  }, [conversation_ids.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Total pending confirmations across all agents in this team */
  const totalPending = conversation_ids.reduce((sum, cid) => sum + (pendingCounts[cid] ?? 0), 0);

  /** Clear persisted storage for this team (call when team is deleted) */
  const clearStorage = useCallback(() => {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  }, [storageKey]);

  return { pendingCounts, totalPending, clearStorage };
}
