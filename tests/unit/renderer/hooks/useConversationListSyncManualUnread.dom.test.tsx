/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/renderer/utils/emitter', () => ({
  addEventListener: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    database: {
      getUserConversations: { invoke: vi.fn().mockResolvedValue({ items: [] }) },
    },
    application: {
      writeRendererLog: { invoke: vi.fn().mockResolvedValue(undefined) },
    },
    conversation: {
      listChanged: { on: vi.fn() },
      responseStream: { on: vi.fn() },
      turnCompleted: { on: vi.fn() },
      confirmation: { remove: { on: vi.fn() } },
    },
  },
}));

import { ipcBridge } from '@/common';
import type { TChatConversation } from '@/common/config/storage';
import {
  getSnapshotConversationName,
  getSnapshotConversationProjectId,
  resetConversationListSyncStore,
  useConversationListSync,
} from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';

const STORAGE_KEY = 'conversation-manual-unread-ids';

describe('useConversationListSync manual unread persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('isManualUnread reflects the persisted set and survives a reload', () => {
    const { result, unmount } = renderHook(() => useConversationListSync());

    act(() => {
      result.current.markManualUnread('conv-1');
    });
    expect(result.current.isManualUnread('conv-1')).toBe(true);
    expect(result.current.isManualUnread('conv-2')).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(['conv-1']));

    unmount();

    // A fresh hook reads the persisted value from localStorage.
    const { result: second } = renderHook(() => useConversationListSync());
    expect(second.current.isManualUnread('conv-1')).toBe(true);
  });

  it('clearManualUnread removes the id and updates localStorage', () => {
    const { result } = renderHook(() => useConversationListSync());

    act(() => {
      result.current.markManualUnread('conv-1');
      result.current.markManualUnread('conv-2');
    });
    expect(result.current.isManualUnread('conv-1')).toBe(true);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(['conv-1', 'conv-2']));

    act(() => {
      result.current.clearManualUnread('conv-1');
    });
    expect(result.current.isManualUnread('conv-1')).toBe(false);
    expect(result.current.isManualUnread('conv-2')).toBe(true);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(['conv-2']));
  });

  it('ignores malformed stored values', () => {
    localStorage.setItem(STORAGE_KEY, 'not-json');
    const { result } = renderHook(() => useConversationListSync());

    expect(result.current.isManualUnread('conv-1')).toBe(false);
  });
});

describe('useConversationListSync account switching and logout reset', () => {
  const getConversationsMock = () => vi.mocked(ipcBridge.database.getUserConversations.invoke);

  beforeEach(() => {
    localStorage.clear();
    resetConversationListSyncStore();
    vi.clearAllMocks();
  });

  afterEach(() => {
    resetConversationListSyncStore();
    vi.clearAllMocks();
  });

  it('clears the previous account conversations on logout and refetches for the next account', async () => {
    getConversationsMock().mockResolvedValueOnce({
      items: [{ id: 'conv-user-a', name: 'Alice chat', project_id: 'proj-a' } as TChatConversation],
    });

    const { result: first, unmount } = renderHook(() => useConversationListSync('user-a'));

    await waitFor(() => {
      expect(first.current.conversations.map((item) => item.id)).toEqual(['conv-user-a']);
    });
    expect(getSnapshotConversationName('conv-user-a')).toBe('Alice chat');
    expect(getSnapshotConversationProjectId('conv-user-a')).toBe('proj-a');

    // Simulate logout: ProtectedLayout unmounts the history provider and AuthContext resets the store.
    unmount();
    act(() => {
      resetConversationListSyncStore();
    });

    expect(getSnapshotConversationName('conv-user-a')).toBeUndefined();
    expect(getSnapshotConversationProjectId('conv-user-a')).toBeUndefined();

    // User B signs in within the same browser tab without a full page reload.
    getConversationsMock().mockResolvedValueOnce({
      items: [{ id: 'conv-user-b', name: 'Brittany chat', project_id: 'proj-b' } as TChatConversation],
    });

    const { result: second } = renderHook(() => useConversationListSync('user-b'));

    await waitFor(() => {
      expect(second.current.conversations.map((item) => item.id)).toEqual(['conv-user-b']);
    });
    expect(getConversationsMock()).toHaveBeenCalledTimes(2);
    expect(getSnapshotConversationName('conv-user-b')).toBe('Brittany chat');
  });

  it('reloads conversations when the authenticated user id changes without an explicit logout', async () => {
    getConversationsMock()
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({
        items: [{ id: 'conv-brittany', name: 'Existing history' } as TChatConversation],
      });

    const { result, rerender } = renderHook(({ userId }: { userId: string }) => useConversationListSync(userId), {
      initialProps: { userId: 'empty-user' },
    });

    await waitFor(() => {
      expect(getConversationsMock()).toHaveBeenCalledTimes(1);
    });
    expect(result.current.conversations).toEqual([]);

    rerender({ userId: 'brittany' });

    await waitFor(() => {
      expect(result.current.conversations.map((item) => item.id)).toEqual(['conv-brittany']);
    });
    expect(getConversationsMock()).toHaveBeenCalledTimes(2);
    // Store listeners must still only be subscribed once across user switches.
    expect(vi.mocked(ipcBridge.conversation.listChanged.on)).toHaveBeenCalledTimes(1);
  });

  it('ignores an in-flight conversation fetch from a signed-out session', async () => {
    let resolveStaleFetch: ((value: { items: TChatConversation[] }) => void) | undefined;
    getConversationsMock().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStaleFetch = resolve;
        })
    );

    const { unmount } = renderHook(() => useConversationListSync('user-a'));
    expect(getConversationsMock()).toHaveBeenCalledTimes(1);

    unmount();
    act(() => {
      resetConversationListSyncStore();
    });

    getConversationsMock().mockResolvedValueOnce({
      items: [{ id: 'conv-user-b', name: 'Fresh session' } as TChatConversation],
    });
    const { result } = renderHook(() => useConversationListSync('user-b'));

    await waitFor(() => {
      expect(result.current.conversations.map((item) => item.id)).toEqual(['conv-user-b']);
    });

    // Resolving the stale user-a promise after logout must not overwrite user-b's state.
    await act(async () => {
      resolveStaleFetch?.({
        items: [{ id: 'conv-user-a', name: 'Leaked stale session' } as TChatConversation],
      });
    });

    expect(result.current.conversations.map((item) => item.id)).toEqual(['conv-user-b']);
  });
});
