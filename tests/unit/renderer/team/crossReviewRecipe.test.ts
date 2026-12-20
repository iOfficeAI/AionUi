import { describe, expect, it } from 'vitest';
import { pickCrossReviewMembers } from '@/renderer/pages/team/crossReview/crossReviewRecipe';

const option = (id: string, backend: string, team_selectable = true) => ({ id, name: id, backend, team_selectable });
const pickedIds = (...assistants: ReturnType<typeof option>[]) => pickCrossReviewMembers(assistants).map((a) => a.id);

describe('pickCrossReviewMembers', () => {
  it('takes one assistant per read-only backend, Claude first', () => {
    expect(
      pickedIds(
        option('bare:agy', 'antigravity'),
        option('bare:codex', 'codex'),
        option('bare:aionrs', 'aionrs'),
        option('bare:claude', 'claude')
      )
    ).toEqual(['bare:claude', 'bare:codex', 'bare:agy']);
  });

  it('prefers the plain CLI assistant to a preset on the same backend', () => {
    expect(pickedIds(option('slides', 'claude'), option('bare:claude', 'claude'))[0]).toBe('bare:claude');
  });

  it('repeats the available assistants up to three members', () => {
    expect(pickedIds(option('bare:claude', 'claude'), option('bare:codex', 'codex'))).toEqual([
      'bare:claude',
      'bare:codex',
      'bare:claude',
    ]);
  });

  it('skips assistants a team cannot use', () => {
    expect(pickedIds(option('bare:claude', 'claude', false), option('bare:codex', 'codex'))).toEqual([
      'bare:codex',
      'bare:codex',
      'bare:codex',
    ]);
  });

  it('falls back to another assistant, and to nobody when none is selectable', () => {
    expect(pickedIds(option('bare:aionrs', 'aionrs'))).toHaveLength(3);
    expect(pickedIds(option('bare:aionrs', 'aionrs', false))).toEqual([]);
  });
});
