import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ipcBridge } from '@/common';
import type { TTeam } from '@/common/types/team/teamTypes';
import { useSiderTeamBadges } from '@/renderer/pages/team/hooks/useSiderTeamBadges';

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      responseStream: { on: vi.fn() },
      confirmation: {
        list: { invoke: vi.fn() },
        remove: { on: vi.fn() },
      },
    },
  },
}));

const team = {
  id: 'team-1',
  user_id: 'user-1',
  name: 'Alpha',
  workspace: '/tmp/workspace',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-1',
  leader_agent_id: 'slot-1',
  session_mode: undefined,
  created_at: 1,
  updated_at: 1,
  assistants: [
    {
      slot_id: 'slot-1',
      conversation_id: 'conv-1',
      role: 'leader',
      assistant_backend: 'claude',
      assistant_name: 'Lead',
      status: 'idle',
      pending_confirmations: 2,
    },
    {
      slot_id: 'slot-2',
      conversation_id: 'conv-2',
      role: 'teammate',
      assistant_backend: 'claude',
      assistant_name: 'Worker',
      status: 'idle',
      pending_confirmations: 1,
    },
  ],
  agents: [],
} as TTeam;

describe('useSiderTeamBadges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ipcBridge.conversation.confirmation.remove.on).mockReturnValue(() => {});
    vi.mocked(ipcBridge.conversation.responseStream.on).mockReturnValue(() => {});
    vi.mocked(ipcBridge.conversation.confirmation.list.invoke).mockResolvedValue([]);
  });

  it('uses backend-provided pending counts without listing every conversation confirmation', async () => {
    const { result } = renderHook(() => useSiderTeamBadges([team]));

    expect(result.current.get('team-1')).toBe(3);
    await waitFor(() => {
      // Only `confirmation.remove` is subscribed now — the backend never emits a
      // dedicated `confirmation.add` (removed with that dead emitter).
      expect(ipcBridge.conversation.confirmation.remove.on).toHaveBeenCalled();
    });
    expect(ipcBridge.conversation.confirmation.list.invoke).not.toHaveBeenCalled();
  });

  it('raises the team badge when a new request arrives on the stream', async () => {
    const { result } = renderHook(() => useSiderTeamBadges([team]));
    vi.mocked(ipcBridge.conversation.confirmation.list.invoke).mockResolvedValue([
      { id: 'a', call_id: 'a', description: '', options: [] },
      { id: 'b', call_id: 'b', description: '', options: [] },
    ]);

    const onFrame = vi.mocked(ipcBridge.conversation.responseStream.on).mock.calls[0][0];
    act(() => onFrame({ type: 'permission', data: {}, msg_id: 'm', conversation_id: 'conv-2' }));

    // conv-1 keeps its 2 from the summary; conv-2 goes from 1 to 2.
    await waitFor(() => expect(result.current.get('team-1')).toBe(4));
  });
});
