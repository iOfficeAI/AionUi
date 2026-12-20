import type { TeamAssistantOption } from '../components/assistantSelectUtils';

/** Backends whose read-only mode refuses edits and commands outright, in leader-preference order. */
const READ_ONLY_BACKENDS = ['claude', 'codex', 'antigravity'];

/** One leader and two reviewers: the smallest team where findings get a second opinion. */
const CROSS_REVIEW_TEAM_SIZE = 3;

/**
 * Pick the members of a cross-review team, leader first.
 *
 * One assistant per enforced read-only backend, so the reviewers are different
 * AIs. When fewer are available the list is repeated up to the team size; with
 * none, the first other selectable assistant stands in. Empty when nothing can
 * be selected.
 */
export function pickCrossReviewMembers(assistants: TeamAssistantOption[]): TeamAssistantOption[] {
  const selectable = assistants.filter((assistant) => assistant.team_selectable !== false);
  const pool = READ_ONLY_BACKENDS.flatMap((backend) => {
    const candidates = selectable.filter((assistant) => assistant.backend === backend);
    // The plain CLI assistant reviews better than a preset tuned for another job.
    const pick = candidates.find((assistant) => assistant.id.startsWith('bare:')) ?? candidates[0];
    return pick ? [pick] : [];
  });
  if (pool.length === 0 && selectable.length > 0) pool.push(selectable[0]);
  if (pool.length === 0) return [];
  return Array.from({ length: CROSS_REVIEW_TEAM_SIZE }, (_, index) => pool[index % pool.length]);
}
