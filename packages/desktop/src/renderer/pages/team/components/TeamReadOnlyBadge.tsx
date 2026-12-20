import React from 'react';
import { Tooltip } from '@arco-design/web-react';
import { Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

type Props = {
  iconColor?: string;
};

/**
 * Stands in for the permission-mode picker in a read-only team: the members'
 * modes are locked, so there is nothing to pick.
 */
const TeamReadOnlyBadge: React.FC<Props> = ({ iconColor }) => {
  const { t } = useTranslation();
  return (
    <Tooltip
      content={t('team.permission.readOnlyTooltip', {
        defaultValue:
          'Read-only team: edits and commands are refused for Claude, Codex and Antigravity; other assistants ask for your approval. Modes are locked.',
      })}
    >
      <span
        data-testid='team-read-only-badge'
        className='inline-flex items-center gap-4px whitespace-nowrap rounded-full border border-solid border-border-2 px-8px py-2px text-12px leading-18px text-t-secondary'
      >
        <Shield theme='outline' size='14' fill={iconColor} />
        {t('team.permission.readOnlyBadge', { defaultValue: 'Read-only' })}
      </span>
    </Tooltip>
  );
};

export default TeamReadOnlyBadge;
