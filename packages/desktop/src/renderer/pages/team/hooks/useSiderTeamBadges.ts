import type { TTeam } from '@/common/types/team/teamTypes';
import { useEffect, useState } from 'react';
import { watchPendingConfirmations } from '../attention/watchPendingConfirmations';

const buildTeamCounts = (teams: TTeam[], liveCounts: ReadonlyMap<string, number>): Map<string, number> => {
  const map = new Map<string, number>();
  for (const team of teams) {
    const total = team.assistants.reduce(
      (sum, assistant) => sum + (liveCounts.get(assistant.conversation_id) ?? assistant.pending_confirmations ?? 0),
      0
    );
    map.set(team.id, total);
  }
  return map;
};

/**
 * Returns pending permission confirmation counts per team ID for the sidebar badge.
 *
 * Uses the backend-provided team agent summary as the initial source of truth,
 * then re-reads a conversation whenever a live event can have changed its count.
 */
export function useSiderTeamBadges(teams: TTeam[]): Map<string, number> {
  const teamSignature = teams
    .map(
      (t) =>
        `${t.id}:${t.assistants
          .map((assistant) => `${assistant.conversation_id || ''}:${assistant.pending_confirmations ?? 0}`)
          .join(',')}`
    )
    .join('|');
  const [counts, setCounts] = useState<Map<string, number>>(() => buildTeamCounts(teams, new Map()));

  useEffect(() => {
    // A refreshed team list replaces the live counts: start again from its summary.
    const liveCounts = new Map<string, number>();
    setCounts(buildTeamCounts(teams, liveCounts));

    // Assistants get their conversation_id once spawned; the signature changes then.
    const conversationIds = teams.flatMap((team) =>
      team.assistants.map((assistant) => assistant.conversation_id).filter(Boolean)
    );
    if (conversationIds.length === 0) return;

    const watcher = watchPendingConfirmations(conversationIds, (conversation_id, count) => {
      liveCounts.set(conversation_id, count);
      setCounts(buildTeamCounts(teams, liveCounts));
    });
    return watcher.stop;
  }, [teamSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  return counts;
}
