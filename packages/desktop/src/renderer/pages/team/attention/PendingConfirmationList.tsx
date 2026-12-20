import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { IConfirmation } from '@/common/chat/chatLib';
import MessagePermission from '@/renderer/pages/conversation/Messages/components/MessagePermission';
import MessageQuestion from '@/renderer/pages/conversation/Messages/MessageQuestion';
import { buildPendingConfirmationMessage } from '@/renderer/pages/conversation/Messages/usePendingConfirmationsRecovery';

type Props = {
  conversation_id: string;
};

/**
 * Every request a member is waiting on, each with its own answer buttons.
 *
 * A request's card stays where it appeared in the conversation, so newer
 * messages push it out of sight while the member stays paused. This list reads
 * the same pending requests from the backend and renders them with the same
 * cards the conversation uses, so an answer here is the answer there.
 */
const PendingConfirmationList: React.FC<Props> = ({ conversation_id }) => {
  const { t } = useTranslation();
  const [pending, setPending] = useState<IConfirmation<unknown>[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const items = await ipcBridge.conversation.confirmation.list.invoke({ conversation_id });
      setPending(items ?? []);
      setFailed(false);
    } catch (error) {
      console.warn('[team-pending-confirmations] failed to list pending confirmations', { conversation_id, error });
      setFailed(true);
    }
  }, [conversation_id]);

  useEffect(() => {
    void load();
    return ipcBridge.conversation.confirmation.remove.on((event) => {
      if (event.conversation_id !== conversation_id) return;
      setPending((items) => (items ?? []).filter((item) => item.id !== event.id && item.call_id !== event.id));
    });
  }, [conversation_id, load]);

  if (failed) {
    return (
      <div className='text-13px text-t-secondary' data-testid='team-pending-confirmation-error'>
        {t('team.attention.loadFailed', { defaultValue: 'Could not read the pending requests.' })}
      </div>
    );
  }
  if (pending === null) return null;
  if (pending.length === 0) {
    return (
      <div className='text-13px text-t-secondary' data-testid='team-pending-confirmation-empty'>
        {t('team.attention.empty', { defaultValue: 'No request is waiting any more.' })}
      </div>
    );
  }
  return (
    <div className='flex flex-col gap-8px' data-testid='team-pending-confirmation-list'>
      {pending.map((confirmation) => {
        const message = buildPendingConfirmationMessage(conversation_id, confirmation);
        return (
          <div key={confirmation.id}>
            {message.type === 'ask' ? <MessageQuestion message={message} /> : <MessagePermission message={message} />}
          </div>
        );
      })}
    </div>
  );
};

export default PendingConfirmationList;
