import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Removal = { id: string; conversation_id: string };

const bridge = vi.hoisted(() => ({
  list: vi.fn(),
  confirm: vi.fn(),
  onRemove: undefined as ((removal: Removal) => void) | undefined,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      confirmation: {
        list: { invoke: bridge.list },
        confirm: { invoke: bridge.confirm },
        remove: {
          on: (handler: (removal: Removal) => void) => {
            bridge.onRemove = handler;
            return () => undefined;
          },
        },
      },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  conversation: { confirmMessage: { invoke: vi.fn() } },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

import PendingConfirmationBadge from '@/renderer/pages/team/attention/PendingConfirmationBadge';

const pending = {
  id: 'confirmation-1',
  call_id: 'call-1',
  title: 'team_read_messages',
  description: 'Allow the aionui-team tool?',
  action: 'mcp',
  options: [
    { label: 'Allow once', value: 'proceed_once' },
    { label: 'Cancel', value: 'cancel' },
  ],
};

describe('PendingConfirmationBadge', () => {
  beforeEach(() => {
    bridge.list.mockReset();
    bridge.confirm.mockReset();
    bridge.confirm.mockResolvedValue(undefined);
  });

  it('shows nothing while no request waits', () => {
    const { container } = render(<PendingConfirmationBadge count={0} conversation_id='conversation-1' />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists the waiting requests on click and answers them from there', async () => {
    bridge.list.mockResolvedValue([pending]);
    render(<PendingConfirmationBadge count={1} conversation_id='conversation-1' />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('team-pending-confirmation'));
    });

    expect(bridge.list).toHaveBeenCalledWith({ conversation_id: 'conversation-1' });
    const list = await screen.findByTestId('team-pending-confirmation-list');
    expect(within(list).getByText('team_read_messages')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(list).getByText('Allow once'));
    });
    expect(bridge.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        conversation_id: 'conversation-1',
        call_id: 'call-1',
        data: { value: 'proceed_once' },
        always_allow: false,
      })
    );

    // Once the backend drops the request, the list says so.
    await act(async () => {
      bridge.onRemove?.({ id: 'confirmation-1', conversation_id: 'conversation-1' });
    });
    expect(await screen.findByTestId('team-pending-confirmation-empty')).toBeInTheDocument();
  });

  it('says so when the requests cannot be read', async () => {
    bridge.list.mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<PendingConfirmationBadge count={1} conversation_id='conversation-1' />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('team-pending-confirmation'));
    });
    expect(await screen.findByTestId('team-pending-confirmation-error')).toBeInTheDocument();
  });
});
