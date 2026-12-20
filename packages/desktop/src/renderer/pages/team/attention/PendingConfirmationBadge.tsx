import React, { useState } from 'react';
import { Popover } from '@arco-design/web-react';
import { Attention } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import PendingConfirmationList from './PendingConfirmationList';

type Props = {
  count: number;
  /** The member's conversation: clicking the badge lists its pending requests. */
  conversation_id?: string;
};

/** Column-header notice shown while a member waits for the user's answer. */
const PendingConfirmationBadge: React.FC<Props> = ({ count, conversation_id }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (count <= 0) return null;
  const badge = (
    <button
      type='button'
      data-testid='team-pending-confirmation'
      aria-haspopup='dialog'
      aria-expanded={conversation_id ? open : undefined}
      title={t('team.attention.tooltip', {
        count,
        defaultValue: 'This member is paused until you answer. Pending requests: {{count}}',
      })}
      className='inline-flex shrink-0 items-center gap-4px whitespace-nowrap rounded-full border-none px-8px py-2px text-12px font-600 leading-18px text-[color:var(--warning)] bg-[rgba(var(--warning-6),0.16)] cursor-pointer'
    >
      <Attention theme='filled' size='14' fill='currentColor' />
      {t('team.attention.badge', { defaultValue: 'Waiting for you' })}
    </button>
  );
  if (!conversation_id) return badge;
  return (
    <Popover
      trigger='click'
      position='bl'
      popupVisible={open}
      onVisibleChange={setOpen}
      title={t('team.attention.listTitle', { defaultValue: 'Requests waiting for your answer' })}
      content={
        <div className='w-420px max-w-[80vw] max-h-[60vh] overflow-y-auto'>
          {open && <PendingConfirmationList conversation_id={conversation_id} />}
        </div>
      }
    >
      {badge}
    </Popover>
  );
};

export default PendingConfirmationBadge;
