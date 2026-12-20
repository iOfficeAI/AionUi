import { beforeEach, describe, expect, it, vi } from 'vitest';

type Frame = { type: string; conversation_id: string };
type Removal = { id: string; conversation_id: string };

const bridge = vi.hoisted(() => ({
  list: vi.fn(),
  onFrame: undefined as ((frame: Frame) => void) | undefined,
  onRemove: undefined as ((removal: Removal) => void) | undefined,
  unsubscribe: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      responseStream: {
        on: (handler: (frame: Frame) => void) => {
          bridge.onFrame = handler;
          return bridge.unsubscribe;
        },
      },
      confirmation: {
        list: { invoke: bridge.list },
        remove: {
          on: (handler: (removal: Removal) => void) => {
            bridge.onRemove = handler;
            return bridge.unsubscribe;
          },
        },
      },
    },
  },
}));

vi.mock('@/renderer/utils/common', () => ({
  removeStack:
    (...args: Array<() => void>) =>
    () =>
      args.forEach((unsubscribe) => unsubscribe()),
}));

import { watchPendingConfirmations } from '@/renderer/pages/team/attention/watchPendingConfirmations';

const pending = (...ids: string[]) => ids.map((id) => ({ id, call_id: id }));

describe('watchPendingConfirmations', () => {
  const onCount = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    bridge.list.mockResolvedValue([]);
  });

  it.each(['permission', 'acp_permission', 'ask'])('reports a new request from a %s frame', async (type) => {
    bridge.list.mockResolvedValue(pending('a', 'b'));
    watchPendingConfirmations(['conv-1'], onCount);

    bridge.onFrame?.({ type, conversation_id: 'conv-1' });

    await vi.waitFor(() => expect(onCount).toHaveBeenCalledWith('conv-1', 2));
  });

  it('still reports one request when the backend cannot be read', async () => {
    bridge.list.mockRejectedValue(new Error('offline'));
    watchPendingConfirmations(['conv-1'], onCount);

    bridge.onFrame?.({ type: 'permission', conversation_id: 'conv-1' });

    await vi.waitFor(() => expect(onCount).toHaveBeenCalledWith('conv-1', 1));
  });

  it('does not count the request that was just answered', async () => {
    bridge.list.mockResolvedValue(pending('a', 'b'));
    watchPendingConfirmations(['conv-1'], onCount);

    bridge.onRemove?.({ id: 'a', conversation_id: 'conv-1' });

    await vi.waitFor(() => expect(onCount).toHaveBeenCalledWith('conv-1', 1));
  });

  it('clears the count when the turn ends', async () => {
    watchPendingConfirmations(['conv-1'], onCount);

    bridge.onFrame?.({ type: 'finish', conversation_id: 'conv-1' });

    await vi.waitFor(() => expect(onCount).toHaveBeenCalledWith('conv-1', 0));
  });

  it('ignores other conversations and ordinary frames', () => {
    watchPendingConfirmations(['conv-1'], onCount);

    bridge.onFrame?.({ type: 'permission', conversation_id: 'conv-2' });
    bridge.onFrame?.({ type: 'content', conversation_id: 'conv-1' });
    bridge.onRemove?.({ id: 'a', conversation_id: 'conv-2' });

    expect(bridge.list).not.toHaveBeenCalled();
  });

  it('drops an older read that finishes after a newer one', async () => {
    let finishOld: (value: unknown) => void = () => {};
    bridge.list.mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)));
    bridge.list.mockResolvedValueOnce(pending('a'));
    const watcher = watchPendingConfirmations(['conv-1'], onCount);

    watcher.refresh('conv-1');
    bridge.onFrame?.({ type: 'permission', conversation_id: 'conv-1' });
    await vi.waitFor(() => expect(onCount).toHaveBeenCalledWith('conv-1', 1));
    finishOld([]);
    await Promise.resolve();
    await Promise.resolve();

    expect(onCount).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes from both channels on stop', () => {
    watchPendingConfirmations(['conv-1'], onCount).stop();

    expect(bridge.unsubscribe).toHaveBeenCalledTimes(2);
  });
});
