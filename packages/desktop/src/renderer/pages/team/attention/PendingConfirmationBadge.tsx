import React from 'react';
import { Attention } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

type Props = {
  count: number;
};

/** Column-header notice shown while a member waits for the user's answer. */
const PendingConfirmationBadge: React.FC<Props> = ({ count }) => {
  const { t } = useTranslation();
  if (count <= 0) return null;
  return (
    <span
      role='status'
      data-testid='team-pending-confirmation'
      title={t('team.attention.tooltip', {
        count,
        defaultValue: 'This member is paused until you answer. Pending requests: {{count}}',
      })}
      className='inline-flex shrink-0 items-center gap-4px whitespace-nowrap rounded-full px-8px py-2px text-12px font-600 leading-18px text-[color:var(--warning)] bg-[rgba(var(--warning-6),0.16)]'
    >
      <Attention theme='filled' size='14' fill='currentColor' />
      {t('team.attention.badge', { defaultValue: 'Waiting for you' })}
    </span>
  );
};

export default PendingConfirmationBadge;
